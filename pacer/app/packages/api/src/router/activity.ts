import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import type { RunSample } from "@acme/engine";
import { and, desc, eq, gte, inArray, lte, ne, or, sql } from "@acme/db";
import { Activity, GarminRaw, Profile } from "@acme/db/schema";
import {
  analyzeRun,
  analyzeRunningForm,
  BEST_EFFORT_DISTANCES,
  bestEfforts,
  trackFromLaps,
} from "@acme/engine";

import { humanizeActivityName } from "../lib/humanize";
import { dayInTimezone, resolveTimezone } from "../lib/timezone";
import { protectedProcedure } from "../trpc";

export interface ActivityWeather {
  tempC: number | null;
  feelsLikeC: number | null;
  humidityPct: number | null;
  windKph: number | null;
  description: string | null;
}

/**
 * Whether Garmin served this account's numbers in Fahrenheit and mph.
 *
 * The weather payload carries no units of its own — Garmin renders it in the
 * account's measurement system. That system lives in the profile settings,
 * which the sync lands under `garmin_raw['userprofile_settings']`.
 */
function isImperial(settings: unknown): boolean | null {
  if (settings == null || typeof settings !== "object") return null;
  const s = settings as Record<string, unknown>;
  const nested = s.userData;
  const system =
    s.measurementSystem ??
    (nested != null && typeof nested === "object"
      ? (nested as Record<string, unknown>).measurementSystem
      : undefined);
  if (typeof system !== "string") return null;
  return system.toLowerCase().startsWith("statute");
}

function parseWeather(
  payload: unknown,
  imperial: boolean | null,
): ActivityWeather | null {
  if (payload == null || typeof payload !== "object") return null;
  const w = payload as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  const temp = num(w.temp);

  // Fallback for the first sync, before the profile settings have landed:
  // nobody runs at 45 °C, so a reading that high is Fahrenheit. It misreads a
  // cold US day (35 °F looks like a plausible 35 °C), which is exactly why it
  // is only the fallback — one sync later the real unit system is known.
  const isF = imperial ?? (temp != null && temp > 45);

  const toC = (v: number | null) =>
    v == null ? null : isF ? Math.round(((v - 32) * 5) / 9) : Math.round(v);
  const toKph = (v: number | null) =>
    v == null ? null : Math.round(isF ? v * 1.609 : v);

  const result: ActivityWeather = {
    tempC: toC(temp),
    feelsLikeC: toC(num(w.apparentTemp)),
    humidityPct: num(w.relativeHumidity),
    windKph: toKph(num(w.windSpeed)),
    description:
      typeof (w.weatherTypeDTO as Record<string, unknown> | undefined)?.desc ===
      "string"
        ? ((w.weatherTypeDTO as Record<string, unknown>).desc as string)
        : null,
  };

  return Object.values(result).every((v) => v == null) ? null : result;
}

export interface ActivitySample {
  t: number; // seconds from activity start
  hr: number | null;
  paceSecPerKm: number | null;
  altitudeM: number | null;
}

/** Metric keys we read, mapped from Garmin's `metricDescriptors` names. */
const SAMPLE_KEYS = {
  directTimestamp: "t",
  directHeartRate: "hr",
  directSpeed: "speed",
  directElevation: "altitudeM",
  sumDistance: "distance",
  directDoubleCadence: "cadence",
} as const;

interface StreamRow {
  t: number;
  hr: number | null;
  speed: number | null;
  altitudeM: number | null;
  distance: number | null;
  cadence: number | null;
}

/**
 * Read `get_activity_details` into rows.
 *
 * Garmin ships the stream column-oriented: `metricDescriptors` names the
 * columns, `activityDetailMetrics[].metrics` holds one row of values each.
 */
function parseStream(payload: unknown): StreamRow[] | null {
  if (payload == null || typeof payload !== "object") return null;
  const d = payload as Record<string, unknown>;
  const descriptors = d.metricDescriptors;
  const rows = d.activityDetailMetrics;
  if (
    !Array.isArray(descriptors) ||
    !Array.isArray(rows) ||
    rows.length === 0
  ) {
    return null;
  }

  const index: Partial<Record<string, number>> = {};
  for (const desc of descriptors) {
    if (desc == null || typeof desc !== "object") continue;
    const key = (desc as Record<string, unknown>).key;
    const i = (desc as Record<string, unknown>).metricsIndex;
    if (
      typeof key === "string" &&
      typeof i === "number" &&
      key in SAMPLE_KEYS
    ) {
      index[SAMPLE_KEYS[key as keyof typeof SAMPLE_KEYS]] = i;
    }
  }
  if (index.t == null) return null;

  const at = (metrics: unknown[], i: number | undefined) => {
    if (i == null) return null;
    const v = metrics[i];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };

  const stream: StreamRow[] = [];
  let startMs: number | null = null;
  for (const row of rows) {
    const metrics = (row as Record<string, unknown> | undefined)?.metrics;
    if (!Array.isArray(metrics)) continue;
    const ts = at(metrics, index.t);
    if (ts == null) continue;
    startMs ??= ts;
    stream.push({
      t: Math.round((ts - startMs) / 1000),
      hr: at(metrics, index.hr),
      speed: at(metrics, index.speed),
      altitudeM: at(metrics, index.altitudeM),
      distance: at(metrics, index.distance),
      cadence: at(metrics, index.cadence),
    });
  }
  return stream.length > 1 ? stream : null;
}

/**
 * The stream as a chart series, downsampled to at most 600 points — beyond
 * that a line chart just draws the same pixels repeatedly.
 */
function chartSamples(stream: StreamRow[]): ActivitySample[] {
  const step = Math.max(1, Math.ceil(stream.length / 600));
  const samples: ActivitySample[] = [];
  for (let r = 0; r < stream.length; r += step) {
    const row = stream[r]!;
    samples.push({
      t: row.t,
      hr: row.hr,
      // Garmin's directSpeed is m/s; the UI reads seconds per kilometre.
      paceSecPerKm:
        row.speed != null && row.speed > 0.3
          ? Math.round(1000 / row.speed)
          : null,
      altitudeM: row.altitudeM,
    });
  }
  return samples;
}

/**
 * The stream as the engine wants it: cumulative distance on every row.
 * Garmin's own running total is used where present; otherwise speed is
 * integrated, which is what the total is anyway.
 */
function runSamples(stream: StreamRow[]): RunSample[] {
  const samples: RunSample[] = [];
  let d = 0;
  let prevT = stream[0]?.t ?? 0;
  for (const row of stream) {
    d = row.distance ?? d + (row.speed ?? 0) * (row.t - prevT);
    prevT = row.t;
    samples.push({
      t: row.t,
      d,
      hr: row.hr,
      alt: row.altitudeM,
      cad: row.cadence,
    });
  }
  return samples;
}

function isRun(sportType: string | null | undefined): boolean {
  return sportType?.toLowerCase().includes("run") ?? false;
}

/** Monday of the week a YYYY-MM-DD day falls in. */
function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// Maximum allowed offset between an Activity.startedAt and "now"
// before we treat the row as garbage and hide it. The 26-hour window:
//   - tolerates the worst real-world timezone offset (UTC+14)
//   - tolerates ±2h of normal clock skew on top of that
//   - is small enough to still hide seed-data / corrupted rows that
//     land days or weeks in the future
// See packages/api/src/router/activity.ts for the regression history
// (TZ-correctness bug in the addon's Garmin sync).
const FUTURE_ROW_HORIZON_MS = 26 * 60 * 60 * 1000;

function futureRowCutoff(): Date {
  return new Date(Date.now() + FUTURE_ROW_HORIZON_MS);
}

/**
 * Humanize raw DB sport/subtype slugs at the API boundary for UI consumers.
 * Returns a shallow copy of the provided row with transformed name fields.
 */
export function humanizeActivityRow<
  T extends { sportType?: string | null; subType?: string | null },
>(activity: T): T {
  return {
    ...activity,
    sportType: activity.sportType
      ? humanizeActivityName(activity.sportType)
      : activity.sportType,
    subType: activity.subType
      ? humanizeActivityName(activity.subType)
      : activity.subType,
  };
}

export const activityRouter = {
  list: protectedProcedure
    .input(
      z.object({
        days: z.number().min(1).max(365).default(30),
        sportType: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const since = new Date(Date.now() - input.days * 24 * 60 * 60 * 1000);

      const conditions = [
        eq(Activity.userId, userId),
        gte(Activity.startedAt, since),
        // Hide implausibly-future rows. We previously used `new Date()`
        // which collided with a TZ-correctness bug in the addon's sync
        // (startTimeLocal stored as UTC for AEST users → morning
        // workouts timestamped ~10h in the future and silently
        // disappeared from the home page until the wall clock caught
        // up). Widen the horizon by ~26h so a sync regression like
        // that fails loudly (we see a future date) instead of hiding
        // data. The addon fix lands in v0.16.22; this guardrail stays
        // so a future timezone regression can't reintroduce silent
        // data-loss.
        lte(Activity.startedAt, futureRowCutoff()),
      ];

      if (input.sportType) {
        conditions.push(eq(Activity.sportType, input.sportType));
      }

      const activities = await ctx.db.query.Activity.findMany({
        where: and(...conditions),
        orderBy: desc(Activity.startedAt),
        limit: 50,
        columns: {
          id: true,
          sportType: true,
          subType: true,
          startedAt: true,
          durationMinutes: true,
          distanceMeters: true,
          avgHr: true,
          strainScore: true,
          vo2maxEstimate: true,
          avgPaceSecPerKm: true,
          calories: true,
          aerobicTE: true,
          anaerobicTE: true,
          avgPower: true,
          normalizedPower: true,
        },
      });

      // Hide tiny incidental activities (< 10 min AND < 500 m). Garmin's
      // auto-detected "phantom walks" otherwise dominate the list and
      // bury real workouts (#158). Same filter as `getRecent` above.
      return activities
        .filter(
          (a) =>
            (a.durationMinutes ?? 0) >= 10 || (a.distanceMeters ?? 0) >= 500,
        )
        .map(humanizeActivityRow);
    }),

  getDetail: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const activity = await ctx.db.query.Activity.findFirst({
        where: and(eq(Activity.id, input.id), eq(Activity.userId, userId)),
      });

      if (!activity) {
        return null;
      }

      const profile = await ctx.db.query.Profile.findFirst({
        where: eq(Profile.userId, userId),
      });

      let runningFormScore = null;
      if (isRun(activity.sportType)) {
        runningFormScore = analyzeRunningForm(
          activity.avgGroundContactTime,
          activity.verticalOscillation,
          activity.strideLength,
          activity.gctBalance,
          activity.avgCadence,
          profile?.heightCm ?? null,
          activity.verticalRatio,
        );
      }

      // Detail Garmin serves per activity but that has no column of its own:
      // it lands raw in garmin_raw (see rootfs/app/scripts/garmin-sync.py) and
      // is reshaped here rather than duplicated into the Activity table.
      const rawRows = await ctx.db
        .select({ endpoint: GarminRaw.endpoint, payload: GarminRaw.payload })
        .from(GarminRaw)
        .where(
          and(
            eq(GarminRaw.userId, userId),
            or(
              // Weather carries no units of its own; the profile settings say
              // which system Garmin rendered it in.
              and(
                eq(GarminRaw.scopeKey, "latest"),
                eq(GarminRaw.endpoint, "userprofile_settings"),
              ),
              activity.garminActivityId
                ? and(
                    eq(GarminRaw.scopeKey, activity.garminActivityId),
                    inArray(GarminRaw.endpoint, [
                      "activity_weather",
                      "activity_details",
                    ]),
                  )
                : undefined,
            ),
          ),
        );

      const rawByEndpoint = new Map(
        rawRows.map((r) => [r.endpoint, r.payload]),
      );
      const imperial = isImperial(rawByEndpoint.get("userprofile_settings"));

      const stream = parseStream(rawByEndpoint.get("activity_details"));
      const run = isRun(activity.sportType);

      // Runs of a similar length are the fair comparison: pace and heart
      // rate over 6 km say little about a 20 km day.
      let similar: {
        id: string;
        startedAt: Date;
        distanceMeters: number;
        paceSecPerKm: number;
        avgHr: number | null;
      }[] = [];
      if (
        run &&
        activity.distanceMeters != null &&
        activity.distanceMeters > 0
      ) {
        const rows = await ctx.db.query.Activity.findMany({
          where: and(
            eq(Activity.userId, userId),
            ne(Activity.id, activity.id),
            sql`lower(${Activity.sportType}) like '%run%'`,
            gte(Activity.distanceMeters, activity.distanceMeters * 0.85),
            lte(Activity.distanceMeters, activity.distanceMeters * 1.15),
            lte(Activity.startedAt, activity.startedAt),
            gte(
              Activity.startedAt,
              new Date(activity.startedAt.getTime() - 365 * 86_400_000),
            ),
          ),
          orderBy: desc(Activity.startedAt),
          limit: 20,
          columns: {
            id: true,
            startedAt: true,
            distanceMeters: true,
            durationMinutes: true,
            avgHr: true,
          },
        });
        similar = rows.flatMap((r) =>
          r.distanceMeters && r.durationMinutes > 0
            ? [
                {
                  id: r.id,
                  startedAt: r.startedAt,
                  distanceMeters: r.distanceMeters,
                  paceSecPerKm:
                    (r.durationMinutes * 60) / (r.distanceMeters / 1000),
                  avgHr: r.avgHr,
                },
              ]
            : [],
        );
      }

      return humanizeActivityRow({
        ...activity,
        runningFormScore,
        weather: parseWeather(rawByEndpoint.get("activity_weather"), imperial),
        samples: stream ? chartSamples(stream) : null,
        analysis: run && stream ? analyzeRun(runSamples(stream)) : null,
        similar,
      });
    }),

  /**
   * Running over time: weekly volume, how pace per heartbeat is moving, and
   * the fastest efforts on record.
   *
   * ponytail: best efforts are read from lap boundaries, not from the full
   * stream — the stream is megabytes per run and only kept for recent ones.
   * With 1 km auto-laps that is exact to the kilometre and conservative in
   * between. Persist per-run efforts at sync time if finer ever matters.
   */
  runOverview: protectedProcedure
    .input(z.object({ weeks: z.number().int().min(4).max(104).default(12) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [profile, rows] = await Promise.all([
        ctx.db.query.Profile.findFirst({
          where: eq(Profile.userId, userId),
          columns: { timezone: true },
        }),
        ctx.db.query.Activity.findMany({
          where: and(
            eq(Activity.userId, userId),
            sql`lower(${Activity.sportType}) like '%run%'`,
            lte(Activity.startedAt, futureRowCutoff()),
          ),
          orderBy: desc(Activity.startedAt),
          columns: {
            id: true,
            startedAt: true,
            durationMinutes: true,
            distanceMeters: true,
            avgHr: true,
            avgCadence: true,
            elevationGain: true,
            aerobicTE: true,
            laps: true,
          },
        }),
      ]);
      const timezone = resolveTimezone(profile?.timezone);

      const runs = rows.flatMap((r) => {
        if (
          !r.distanceMeters ||
          r.distanceMeters < 500 ||
          r.durationMinutes <= 0
        ) {
          return [];
        }
        const seconds = r.durationMinutes * 60;
        const speed = r.distanceMeters / seconds;
        return [
          {
            id: r.id,
            startedAt: r.startedAt,
            day: dayInTimezone(r.startedAt, timezone),
            distanceMeters: r.distanceMeters,
            seconds,
            paceSecPerKm: seconds / (r.distanceMeters / 1000),
            avgHr: r.avgHr,
            avgCadence: r.avgCadence,
            elevationGain: r.elevationGain,
            aerobicTE: r.aerobicTE,
            // Metres per minute per heartbeat: comparable across runs of
            // different pace, and it rises as aerobic fitness does.
            efficiency: r.avgHr && r.avgHr > 0 ? (speed * 60) / r.avgHr : null,
            laps: r.laps,
          },
        ];
      });

      // Weekly totals, oldest first, empty weeks included.
      const today = dayInTimezone(new Date(), timezone);
      const thisWeek = weekStart(today);
      const weeks = Array.from({ length: input.weeks }, (_, i) => {
        const start = new Date(`${thisWeek}T12:00:00Z`);
        start.setUTCDate(start.getUTCDate() - (input.weeks - 1 - i) * 7);
        const key = start.toISOString().slice(0, 10);
        const inWeek = runs.filter((r) => weekStart(r.day) === key);
        return {
          weekStart: key,
          runs: inWeek.length,
          distanceMeters: inWeek.reduce((s, r) => s + r.distanceMeters, 0),
          seconds: inWeek.reduce((s, r) => s + r.seconds, 0),
          longestMeters: inWeek.reduce(
            (m, r) => Math.max(m, r.distanceMeters),
            0,
          ),
        };
      });

      // Best efforts: all-time, and inside the selected window for contrast.
      const windowStart = weeks[0]!.weekStart;
      const records = BEST_EFFORT_DISTANCES.map((distanceM) => {
        let allTime: { seconds: number; id: string; day: string } | null = null;
        let recent: { seconds: number; id: string; day: string } | null = null;
        for (const run of runs) {
          const track =
            run.laps && run.laps.length > 0
              ? trackFromLaps(run.laps)
              : [
                  { t: 0, d: 0 },
                  { t: run.seconds, d: run.distanceMeters },
                ];
          const effort = bestEfforts(track, [distanceM])[0];
          if (!effort) continue;
          const entry = { seconds: effort.seconds, id: run.id, day: run.day };
          if (!allTime || effort.seconds < allTime.seconds) allTime = entry;
          if (
            run.day >= windowStart &&
            (!recent || effort.seconds < recent.seconds)
          ) {
            recent = entry;
          }
        }
        return { distanceM, allTime, recent };
      }).filter((r) => r.allTime != null);

      const inWindow = runs.filter((r) => r.day >= windowStart);

      // The running week is only as old as today: comparing its total with
      // four finished weeks would call every Wednesday a slow week. So the
      // weeks before are cut at the same weekday.
      const weekdayIndex = (day: string) =>
        (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
      const todayIndex = weekdayIndex(today);
      const toDate = weeks.slice(-5, -1).map((week) => {
        const upToToday = runs.filter(
          (r) =>
            weekStart(r.day) === week.weekStart &&
            weekdayIndex(r.day) <= todayIndex,
        );
        return {
          distanceMeters: upToToday.reduce((s, r) => s + r.distanceMeters, 0),
          longestMeters: upToToday.reduce(
            (m, r) => Math.max(m, r.distanceMeters),
            0,
          ),
        };
      });
      const span = (values: number[]) => ({
        min: Math.min(...values),
        max: Math.max(...values),
      });

      return {
        weeks,
        records,
        runs: inWindow.map(({ laps: _laps, ...run }) => run),
        /** 0 = Monday … 6 = Sunday, in the athlete's zone. */
        weekday: todayIndex,
        // This week so far, against the four weeks before it up to the same
        // weekday — what "a lot" or "little" has to be read against.
        weekToDate: {
          distance: span(toDate.map((w) => w.distanceMeters)),
          longest: span(toDate.map((w) => w.longestMeters)),
        },
        medianEfficiency: median(
          inWindow.flatMap((r) => (r.efficiency != null ? [r.efficiency] : [])),
        ),
      };
    }),

  getRecent: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;

    // Hide implausibly-future activities. The 26-hour window
    // protects against the TZ-correctness regression that used to
    // hide AEST morning workouts (see `list` above for details)
    // while still excluding actual clock-skew / seed-data anomalies.
    //
    // We over-fetch (15) then filter client-side for the home page
    // top-3 so auto-detected micro-activities (Garmin's "incidental"
    // 1-minute walks etc.) don't push the user's real workout out
    // of the carousel. See issue #143.
    const activities = await ctx.db.query.Activity.findMany({
      where: and(
        eq(Activity.userId, userId),
        lte(Activity.startedAt, futureRowCutoff()),
      ),
      orderBy: desc(Activity.startedAt),
      limit: 15,
      columns: {
        id: true,
        sportType: true,
        subType: true,
        startedAt: true,
        durationMinutes: true,
        distanceMeters: true,
        avgHr: true,
        strainScore: true,
        calories: true,
      },
    });

    // Hide tiny incidental activities (< 10 min AND < 500 m) so a real
    // workout always surfaces on the home carousel. If everything we
    // have is "incidental", fall back to the raw list rather than
    // showing nothing.
    const meaningful = activities.filter(
      (a) => (a.durationMinutes ?? 0) >= 10 || (a.distanceMeters ?? 0) >= 500,
    );
    return (meaningful.length > 0 ? meaningful : activities)
      .slice(0, 5)
      .map(humanizeActivityRow);
  }),
} satisfies TRPCRouterRecord;
