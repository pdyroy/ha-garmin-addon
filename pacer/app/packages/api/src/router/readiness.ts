import type { TRPCRouterRecord } from "@trpc/server";

import type { db as Database } from "@acme/db/client";
import type { DailyMetricInput, ReadinessZone } from "@acme/engine";
import { and, desc, eq, gte } from "@acme/db";
import {
  Activity,
  DailyMetric,
  Profile,
  ReadinessScore,
} from "@acme/db/schema";
import {
  calculateReadiness,
  computeBaselines,
  computeStrainScore,
  computeTargetStrain,
  getReadinessZone,
} from "@acme/engine";

import type { RangeDirection } from "../lib/normal-range";
import { assessAgainstRange } from "../lib/normal-range";
import { localIsoDay } from "../lib/timezone";
import { protectedProcedure } from "../trpc";
import { aggregateDailyLoads } from "./analytics";

export type DataQualityStatus = "good" | "missing" | "stale";

export interface DataQuality {
  hrv: DataQualityStatus;
  sleep: DataQualityStatus;
  restingHr: DataQualityStatus;
  trainingLoad: DataQualityStatus;
}

function daysBetween(dateStr: string, today: string): number {
  return Math.floor(
    (new Date(today).getTime() - new Date(dateStr).getTime()) /
      (1000 * 60 * 60 * 24),
  );
}

export function computeDataQuality(
  metric: typeof DailyMetric.$inferSelect | null,
  recentMetrics: (typeof DailyMetric.$inferSelect)[],
  recentActivityCount: number,
  today: string,
): DataQuality {
  const metricDate =
    metric?.date != null
      ? typeof metric.date === "string"
        ? metric.date
        : (metric.date as Date).toISOString().split("T")[0]!
      : null;
  const daysOld = metricDate ? daysBetween(metricDate, today) : 999;
  const stale = daysOld > 3;

  // Garmin publishes daily HRV / sleep / RHR with a delay — today's row is
  // often created by an activity sync hours before the next-morning health
  // snapshot lands. Treat each field as "good" if any of the last 3 days
  // has a value, "stale" if the most recent value is 4-7 days old, and
  // "missing" only when there has been no value for >7 days. This matches
  // how the engine actually consumes these metrics (it uses the most recent
  // non-null reading against the baseline window).
  function fieldQuality(
    pick: (row: typeof DailyMetric.$inferSelect) => number | null | undefined,
  ): DataQualityStatus {
    const todayValue = metric ? pick(metric) : null;
    if (todayValue != null) return stale ? "stale" : "good";
    for (const row of recentMetrics) {
      const v = pick(row);
      if (v != null) {
        const rowDate =
          typeof row.date === "string"
            ? row.date
            : (row.date as Date).toISOString().split("T")[0]!;
        const age = daysBetween(rowDate, today);
        if (age <= 3) return "good";
        if (age <= 7) return "stale";
        return "missing";
      }
    }
    return "missing";
  }

  return {
    hrv: fieldQuality((r) => r.hrv),
    sleep: fieldQuality((r) => r.totalSleepMinutes),
    restingHr: fieldQuality((r) => r.restingHr),
    trainingLoad:
      recentActivityCount === 0 ? "missing" : daysOld > 7 ? "stale" : "good",
  };
}

function computeConfidence(dq: DataQuality): number {
  let confidence = 1.0;
  if (dq.hrv !== "good") confidence -= 0.15;
  if (dq.sleep !== "good") confidence -= 0.1;
  if (dq.restingHr !== "good") confidence -= 0.1;
  if (dq.trainingLoad !== "good") confidence -= 0.1;
  return Math.max(confidence, 0.3);
}

/**
 * Resolve the HRV component score for a cached ReadinessScore row.
 *
 * Cached rows can have the dedicated `hrvComponent` column null while
 * the same value is preserved inside the `factors` JSONB blob — this
 * was the on-disk shape for Garmin-native rows written by v0.16.18 /
 * v0.16.19 before the dedicated columns were added.
 *
 * Walk the same two layers `getReadinessComponent()` in the UI does
 * (apps/nextjs/src/app/_components/readiness-helpers.ts), so the
 * action-copy gate sees the same component score the user sees in
 * the HRV tile.
 */
function pickHrvComponent(
  topColumn: number | null,
  factorsBlob: unknown,
): number | null {
  if (typeof topColumn === "number") return topColumn;
  if (factorsBlob && typeof factorsBlob === "object") {
    const candidate = (factorsBlob as Record<string, unknown>).hrv;
    if (typeof candidate === "number") return candidate;
  }
  return null;
}

export function buildActionSuggestion(
  score: number,
  zone: ReadinessZone,
  dq: DataQuality,
  metric: typeof DailyMetric.$inferSelect | null,
  recentMetrics: (typeof DailyMetric.$inferSelect)[] = [],
  hrvComponentScore: number | null = null,
): string {
  const scoreZone = getReadinessZone(score);
  const resolvedZone = zone === scoreZone ? zone : scoreZone;

  // Anchor copy on the engine's zone (prime/high/moderate/low/poor) so the
  // action suggestion stays consistent with the readiness subtitle. Previously
  // this switched on bare score with a single `>= 60` cutoff, which collided
  // with the engine's 5-zone scale: a score of 45 produced zone="moderate" but
  // the action suggestion fell into the `< 60` branch and told the user to
  // skip their planned session and walk.
  if (resolvedZone === "prime") {
    return "Du bist gut erholt — heute passt eine Qualitätseinheit oder ein Wettkampf.";
  }
  if (resolvedZone === "high") {
    return "Hohe Readiness — zieh die geplante Einheit so durch, wie sie geschrieben ist.";
  }
  if (resolvedZone === "moderate") {
    return "Moderate Readiness — die geplante Einheit ja, aber etwas kürzer und in Zone 2.";
  }

  // Low / poor zones — the user *should* be advised to back off. Keep the
  // detail actionable while using the same lookback as the engine because
  // today's row may not have HRV yet (Garmin publishes daily HRV the next
  // morning).
  const recentHrv =
    metric?.hrv ?? recentMetrics.find((r) => r.hrv != null)?.hrv ?? null;
  if (dq.hrv === "missing") {
    return "Heute locker — HRV-Daten fehlen. Statt der geplanten Einheit lieber 30 Minuten locker gehen.";
  }
  // Only blame HRV when the engine actually scored it below baseline.
  // `hrvComponentScore < 40` matches the same threshold the engine uses in
  // generateExplanation() to surface "HRV X% below baseline" as a negative
  // factor. Without this guard the message would assert "HRV of Xms is below
  // baseline" even when the HRV component is in the optimal range (e.g.,
  // readiness is low because of sleep debt or training load, not HRV).
  const hrvIsLow = hrvComponentScore != null && hrvComponentScore < 40;
  if (hrvIsLow && recentHrv != null) {
    return `Heute locker — deine HRV liegt mit ${recentHrv.toFixed(0)} ms unter deinem Normalwert. Statt der geplanten Einheit lieber 30 Minuten locker gehen.`;
  }
  if (dq.sleep !== "good" || metric?.sleepDebtMinutes != null) {
    const debt = metric?.sleepDebtMinutes ?? 0;
    if (debt > 0) {
      const h = Math.floor(debt / 60);
      const m = debt % 60;
      return `Plane heute Nacht ${h > 0 ? `${h} h ` : ""}${m} min zusätzlichen Schlaf ein, um das Schlafdefizit abzubauen.`;
    }
    return "Gönn dir heute Nacht extra Schlaf — das unterstützt die Erholung.";
  }
  return "Deine Trainingslast ist zuletzt hoch. Heute nur locker (Zone 1–2) oder komplett ruhen.";
}

// Convert a DB row to engine input
function toMetricInput(row: typeof DailyMetric.$inferSelect): DailyMetricInput {
  return {
    date: typeof row.date === "string" ? row.date : row.date,
    sleepScore: row.sleepScore,
    totalSleepMinutes: row.totalSleepMinutes,
    deepSleepMinutes: row.deepSleepMinutes,
    remSleepMinutes: row.remSleepMinutes,
    lightSleepMinutes: row.lightSleepMinutes,
    awakeMinutes: row.awakeMinutes,
    hrv: row.hrv,
    restingHr: row.restingHr,
    maxHr: row.maxHr,
    stressScore: row.stressScore,
    bodyBatteryStart: row.bodyBatteryStart,
    bodyBatteryEnd: row.bodyBatteryEnd,
    steps: row.steps,
    calories: row.calories,
    garminTrainingReadiness: row.garminTrainingReadiness,
    garminTrainingLoad: row.garminTrainingLoad,
    respirationRate: row.respirationRate ?? null,
    spo2: row.spo2 ?? null,
    skinTemp: row.skinTemp ?? null,
    intensityMinutes: row.intensityMinutes ?? null,
    floorsClimbed: row.floorsClimbed ?? null,
    bodyBatteryHigh: row.bodyBatteryHigh ?? null,
    bodyBatteryLow: row.bodyBatteryLow ?? null,
    hrvOvernight: row.hrvOvernight ?? null,
    sleepStartTime: row.sleepStartTime ?? null,
    sleepEndTime: row.sleepEndTime ?? null,
    sleepNeedMinutes: row.sleepNeedMinutes ?? null,
    sleepDebtMinutes: row.sleepDebtMinutes ?? null,
  };
}

// Machine-style explanations written by metrics-compute.py look like:
//   "Buchheit composite: 67/100 (hrv=74, sleep=52, load=36, ...)"
//   "Garmin Training Readiness: 72/100 (high)"
// They are for the HA sensor, not the athlete; replace them with the zone
// sentence at read time.
function isLegacyDebugExplanation(text: string): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  return (
    t.includes("composite:") ||
    /\d+\/100/.test(t) ||
    /hrv=\d/.test(t) ||
    /(load|stress|rhr|spo2|rr)=\d/.test(t)
  );
}

function defaultZoneExplanation(zone: string | null): string {
  switch (zone) {
    case "prime":
      return "Optimale Readiness — guter Tag für Intensität.";
    case "high":
      return "Hohe Readiness — normaler Trainingstag.";
    case "moderate":
      return "Moderate Readiness — wie geplant trainieren, aber auf den Körper hören.";
    case "low":
      return "Niedrige Readiness — heute locker bleiben.";
    case "poor":
      return "Schwache Readiness — nur Ruhe oder leichte Erholung.";
    default:
      return "Deine Werte liegen nah an deinem Normalwert — normaler Trainingstag.";
  }
}

/** Days of history the normal ranges are drawn from. */
const RANGE_DAYS = 28;

/** The measurements the daily findings table reports, in display order. */
const FINDING_METRICS: {
  key: string;
  label: string;
  unit: string;
  digits: number;
  direction: RangeDirection;
  read: (m: typeof DailyMetric.$inferSelect) => number | null;
}[] = [
  {
    key: "hrv",
    label: "HRV",
    unit: "ms",
    digits: 0,
    direction: "higherIsBetter",
    read: (m) => m.hrv,
  },
  {
    key: "restingHr",
    label: "Ruhepuls",
    unit: "bpm",
    digits: 0,
    direction: "lowerIsBetter",
    read: (m) => m.restingHr,
  },
  {
    key: "sleep",
    label: "Schlafdauer",
    unit: "h",
    digits: 1,
    direction: "higherIsBetter",
    read: (m) =>
      m.totalSleepMinutes != null ? m.totalSleepMinutes / 60 : null,
  },
  {
    key: "sleepScore",
    label: "Schlafwert",
    unit: "",
    digits: 0,
    direction: "higherIsBetter",
    read: (m) => m.sleepScore,
  },
  {
    key: "stress",
    label: "Stress",
    unit: "",
    digits: 0,
    direction: "lowerIsBetter",
    read: (m) => m.stressScore,
  },
  {
    key: "respiration",
    label: "Atemfrequenz",
    unit: "/min",
    digits: 1,
    direction: "neutral",
    read: (m) => m.respirationRate,
  },
  {
    key: "spo2",
    label: "SpO₂",
    unit: "%",
    digits: 0,
    direction: "higherIsBetter",
    read: (m) => m.spo2,
  },
  {
    key: "skinTemp",
    label: "Hauttemperatur",
    unit: "°C",
    digits: 1,
    direction: "neutral",
    read: (m) => m.skinTemp,
  },
];

/**
 * Last night's measurements on the athlete's own normal range — the table on
 * Heute, and what the coach is told so both say the same thing.
 */
export async function loadFindings(db: typeof Database, userId: string) {
  const today = localIsoDay(0);
  const [rows, scores] = await Promise.all([
    db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(RANGE_DAYS)),
      ),
      orderBy: desc(DailyMetric.date),
    }),
    db.query.ReadinessScore.findMany({
      where: and(
        eq(ReadinessScore.userId, userId),
        gte(ReadinessScore.date, localIsoDay(RANGE_DAYS)),
      ),
      columns: { date: true, score: true },
    }),
  ]);
  // Where the readiness score itself usually sits, so today's can be read
  // against it like every other value. The reference value is irrelevant:
  // only the range is used.
  const usualReadiness = assessAgainstRange(
    0,
    scores.filter((s) => s.date < today).map((s) => s.score),
    "higherIsBetter",
  ).range;

  // Last night's data may not have synced yet; yesterday's row is still
  // worth showing as long as the table says which day it is from.
  const current = rows.find((r) => r.date <= today);
  if (!current || current.date < localIsoDay(1)) {
    return { date: null, findings: [], outside: 0, usualReadiness };
  }
  const history = rows.filter((r) => r.date < current.date);

  const findings = FINDING_METRICS.flatMap((metric) => {
    const value = metric.read(current);
    if (value == null) return [];
    const past = history.flatMap((r) => {
      const v = metric.read(r);
      return v == null ? [] : [v];
    });
    return [
      {
        key: metric.key,
        label: metric.label,
        unit: metric.unit,
        digits: metric.digits,
        ...assessAgainstRange(
          value,
          past,
          metric.direction,
          10 ** -metric.digits,
        ),
        // The scale the range bar is drawn on: everything seen recently.
        scale: {
          min: Math.min(value, ...past),
          max: Math.max(value, ...past),
        },
      },
    ];
  });

  return {
    date: current.date,
    findings,
    outside: findings.filter((f) => f.deviation !== "none").length,
    usualReadiness,
  };
}

export const readinessRouter = {
  /**
   * Today's measurements, each against the athlete's own normal range of the
   * preceding four weeks. A metric the watch does not record is left out.
   */
  getFindings: protectedProcedure.query(({ ctx }) =>
    loadFindings(ctx.db, ctx.session.user.id),
  ),

  getToday: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const today = localIsoDay(0);

    // Always fetch today's metric for confidence/quality computation
    const todayDbMetric = await ctx.db.query.DailyMetric.findFirst({
      where: and(eq(DailyMetric.userId, userId), eq(DailyMetric.date, today)),
    });

    // Fetch the last 8 days of metrics so computeDataQuality can fall back
    // to the most recent non-null reading for each field (HRV, sleep, RHR).
    const recentMetricsForDQ = await ctx.db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(8)),
      ),
      orderBy: desc(DailyMetric.date),
    });

    // Fetch recent activities to determine training load data quality.
    // 28 days rather than 7: the training-load component compares this week
    // against the athlete's own 21-day chronic window, so a 7-day fetch
    // leaves the chronic side empty and the component permanently neutral.
    const recentActivities = await ctx.db.query.Activity.findMany({
      where: and(
        eq(Activity.userId, userId),
        gte(Activity.startedAt, new Date(Date.now() - 28 * 86400000)),
      ),
      orderBy: desc(Activity.startedAt),
    });

    const dq = computeDataQuality(
      todayDbMetric ?? null,
      recentMetricsForDQ,
      recentActivities.length,
      today,
    );
    const confidence = computeConfidence(dq);
    const doNotOverinterpret = confidence < 0.5;

    // Check if already computed today
    const existing = await ctx.db.query.ReadinessScore.findFirst({
      where: and(
        eq(ReadinessScore.userId, userId),
        eq(ReadinessScore.date, today),
      ),
    });
    if (existing) {
      const existingZone =
        existing.zone === getReadinessZone(existing.score)
          ? existing.zone
          : getReadinessZone(existing.score);
      // Cached rows can have `hrvComponent` null while the score is still
      // present in the `factors` JSONB (Garmin-native rows from v0.16.18 /
      // v0.16.19). Walk the same layered lookup the UI uses
      // (apps/nextjs/.../readiness-helpers.ts) so the action-copy gate
      // does not treat those rows as having no HRV component.
      const cachedHrvComponent = pickHrvComponent(
        existing.hrvComponent,
        existing.factors,
      );
      const actionSuggestion = buildActionSuggestion(
        existing.score,
        existingZone,
        dq,
        todayDbMetric ?? null,
        recentMetricsForDQ,
        cachedHrvComponent,
      );
      // Sanitize stale debug-style explanations written by older builds of
      // the engine, e.g.:
      //   "Buchheit composite: 67/100 (hrv=74, sleep=52, load=36, ...)"
      // The current generateExplanation() never emits this shape, but older
      // rows persist in ReadinessScore. Replace with a generic zone-based
      // message until the row is recomputed.
      const explanation =
        existing.explanation && isLegacyDebugExplanation(existing.explanation)
          ? defaultZoneExplanation(existing.zone)
          : existing.explanation;
      // Recompute the WHOOP-style target-strain band on every call. The
      // band is derived from readiness score + recent strain history, not
      // persisted on `ReadinessScore`, so omitting it here causes the
      // DailyOutlookCard to silently disappear on the second-and-later
      // page load of the day (cached branch returns no `targetStrain`,
      // fresh-compute branch below does). See issue #144.
      const cachedStrainScores = recentActivities.map(
        (a) => a.strainScore ?? computeStrainScore(a.trimpScore ?? 0),
      );
      const targetStrain = computeTargetStrain(
        existing.score,
        cachedStrainScores.slice(0, 14),
      );
      return {
        ...existing,
        explanation,
        confidence,
        dataQuality: dq,
        actionSuggestion,
        doNotOverinterpret,
        targetStrain,
      };
    }

    // Compute fresh
    const recentMetrics = await ctx.db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(30)),
      ),
      orderBy: desc(DailyMetric.date),
      limit: 30,
    });

    if (recentMetrics.length === 0) {
      return null; // No data yet
    }

    const profile = await ctx.db.query.Profile.findFirst({
      where: eq(Profile.userId, userId),
    });

    const metricInputs = recentMetrics.map(toMetricInput);
    const baselines = computeBaselines(metricInputs, profile?.sex ?? null);

    // Per-activity strain, still what the target-strain band below expects.
    const recentStrainScores = recentActivities.map(
      (a) => a.strainScore ?? computeStrainScore(a.trimpScore ?? 0),
    );

    // The load component needs one entry per CALENDAR DAY, zero-padded for
    // rest days. Passing one entry per activity — as this did — made the
    // acute and chronic windows cover the same handful of sessions for a
    // two-sessions-a-week athlete, pinning the ratio near 1.0 and the
    // component at a near-constant regardless of what was actually trained.
    const { dailyLoadsRecent } = aggregateDailyLoads(
      recentActivities,
      28,
      profile?.timezone ?? null,
    );

    const todayMetric = metricInputs[0]!;
    const result = calculateReadiness({
      todayMetrics: todayMetric,
      dailyLoadsRecent,
      baselines,
    });

    const actionSuggestion = buildActionSuggestion(
      result.score,
      result.zone,
      dq,
      todayDbMetric ?? null,
      recentMetricsForDQ,
      result.components.hrv,
    );

    // Daily target-strain band (WHOOP-style coaching) — uses readiness
    // zone for the default band and personalises toward the athlete's
    // recent strain history when ≥7 sessions are available.
    const targetStrain = computeTargetStrain(
      result.score,
      recentStrainScores.slice(0, 14),
    );

    // Store the computed score
    await ctx.db.insert(ReadinessScore).values({
      userId,
      date: today,
      score: result.score,
      zone: result.zone,
      sleepQuantityComponent: result.components.sleepQuantity,
      sleepQualityComponent: result.components.sleepQuality,
      hrvComponent: result.components.hrv,
      restingHrComponent: result.components.restingHr,
      trainingLoadComponent: result.components.trainingLoad,
      stressComponent: result.components.stress,
      explanation: result.explanation,
      factors: result.components,
    });

    return {
      score: result.score,
      zone: result.zone,
      color: result.color,
      explanation: result.explanation,
      components: result.components,
      confidence,
      dataQuality: dq,
      actionSuggestion,
      doNotOverinterpret,
      targetStrain,
    };
  }),
} satisfies TRPCRouterRecord;
