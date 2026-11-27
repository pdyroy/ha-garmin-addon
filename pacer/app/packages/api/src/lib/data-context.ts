// ---------------------------------------------------------------------------
// Build a structured text summary of the athlete's Garmin data for the LLM.
// ---------------------------------------------------------------------------

import type {
  DailyMetricInput,
  HrvRhrDailyPoint,
  MovementPattern,
} from "@acme/engine";
import { and, asc, desc, eq, gte, inArray, sql } from "@acme/db";
import {
  Activity,
  AdvancedMetric,
  AthleteBaseline,
  CustomExercise,
  DailyMetric,
  GarminRaw,
  Intervention,
  JournalEntry,
  Profile,
  ReadinessScore,
  StrengthSet,
  VO2maxEstimate,
} from "@acme/db/schema";
import {
  analyzeRun,
  classifyHrvRhrQuadrant,
  computeACWR,
  computeCoverage,
  computeFitnessAge,
  computeHrvBaselineStatus,
  computeRecords,
  computeSleepRegularityIndex,
  computeStrainScore,
  computeTrainingLoads,
  countConsecutiveHardDays,
  findExercise,
  getLatestNightSignal,
  groupSessions,
  PATTERN_LABELS,
  predictRaceTimesAdaptive,
} from "@acme/engine";

import { loadRunOverview, parseStream, runSamples } from "../router/activity";
import { aggregateDailyLoads } from "../router/analytics";
import { loadFindings } from "../router/readiness";
import { loadPopulationReference } from "../router/vitals";
import { humanizeActivityName } from "./humanize";
import { isMemoryEnabled, renderHistoryBlock, retrieveHistory } from "./memory";
import {
  buildRunDigest,
  detectPerMinuteWanted,
  detectRunDetailIntent,
  fmtPace,
  parsePerMinuteSeries,
  parseRunTarget,
} from "./run-digest";
import {
  dayInTimezone,
  localIsoDay,
  resolveTimezone,
  todayInTimezone,
} from "./timezone";
import { pickBestVO2maxEstimate } from "./vo2max";

// Drizzle db type — keep generic to avoid coupling to the concrete client
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = any;

function prettySport(code: string | null | undefined): string {
  return code ? humanizeActivityName(code) : "Activity";
}

export function humanizeActivities<
  T extends { sportType: string | null | undefined },
>(items: T[]): (T & { sportTypeLabel: string })[] {
  return items.map((item) => ({
    ...item,
    sportTypeLabel: prettySport(item.sportType),
  }));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Intent detection — widen the recent-activities window when the user asks
// aggregate / historical questions ("this year", "all my runs", "summary",
// "report", "lifetime", "year to date", etc.). Returns the recommended
// recent-activities window in days; default 14 preserves prior behavior.
// ---------------------------------------------------------------------------

const AGGREGATE_INTENT_PATTERNS: RegExp[] = [
  /\ball (my|of my)\b/i,
  /\bthis year\b/i,
  /\byear[\s-]?to[\s-]?date\b/i,
  /\bytd\b/i,
  /\blast year\b/i,
  /\blast (6|six|9|nine|12|twelve) months?\b/i,
  /\bsince (january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|october|oct|november|nov|december|dec|\d{4})\b/i,
  /\b(annual|yearly|lifetime|all-time|alltime|overall|cumulative)\b/i,
  /\b(report|summary|breakdown|overview|trend|trends|history|historical)\b/i,
  /\b(every|each) (run|ride|swim|workout|session|activity)\b/i,
  // German. Everything the athlete reads is German (see the Language rules in
  // agent-prompts.ts), so the athlete writes German too — and an
  // English-only matcher left every German aggregate question on the narrow
  // 14-day / 10-activity window, which is the one case that needs the wide
  // one. The run-detail matcher in run-digest.ts was bilingual from the
  // start; this one was not.
  /\b(alle|all) (meine[nr]?|meiner)\b/i,
  /\bdieses jahr\b/i,
  /\bletztes jahr\b/i,
  /\bseit (januar|jan|februar|feb|märz|maerz|mrz|april|apr|mai|juni|jun|juli|jul|august|aug|september|sep|oktober|okt|november|nov|dezember|dez|jahresbeginn|jahresanfang|\d{4})\b/i,
  /\b(letzten|vergangenen) (6|sechs|9|neun|12|zwölf|zwoelf) monate?n?\b/i,
  /\b(jahres\w*|gesamt\w*|insgesamt|bisher|seitdem)\b/i,
  /\b(bericht|zusammenfassung|überblick|ueberblick|übersicht|uebersicht|auswertung|verlauf|historie|entwicklung|statistik\w*|bilanz)\b/i,
  /\bjede[rns]? (lauf|läufe|laeufe|einheit|training|workout|aktivität|aktivitaet)\b/i,
  /\b(wie viele?|wieviel\w*) (läufe|laeufe|kilometer|km|einheiten|aktivitäten|aktivitaeten|trainings?)\b/i,
];

export interface AggregateIntent {
  isAggregate: boolean;
  windowDays: number;
  activityLimit: number;
}

export function detectAggregateIntent(message: string): AggregateIntent {
  if (!message) {
    return { isAggregate: false, windowDays: 14, activityLimit: 10 };
  }
  const hit = AGGREGATE_INTENT_PATTERNS.some((re) => re.test(message));
  return hit
    ? { isAggregate: true, windowDays: 365, activityLimit: 500 }
    : { isAggregate: false, windowDays: 14, activityLimit: 10 };
}

/**
 * Minimal structural shape the run-detail selector reads off an activity.
 */
type RunCandidate = Pick<typeof Activity.$inferSelect, "id" | "sportType">;

/**
 * Pick the session the run-detail digest should describe. Both lists are
 * newest-first (desc order). Prefers the most recent run; if a specific day
 * was named and no run is on it, falls back to the newest activity of any
 * kind on that day, then to the newest run in the whole window, then the
 * newest activity. (This used to reverse the newest-first list and select the
 * OLDEST run, so a "letzter Lauf" question was answered from the oldest
 * 30-day session.)
 */
export function selectMostRecentRun(
  candidates: RunCandidate[],
  all: RunCandidate[],
): RunCandidate | undefined {
  const isRun = (a: RunCandidate) =>
    (a.sportType ?? "").toLowerCase().includes("run");
  return candidates.find(isRun) ?? candidates[0] ?? all.find(isRun) ?? all[0];
}

/** "22:30", "1:45:10" — a time over a distance. */
function fmtClock(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function distanceLabel(meters: number): string {
  if (meters === 1609.34) return "1 mile";
  if (meters === 21097.5) return "half marathon";
  if (meters === 42195) return "marathon";
  return meters < 1000 ? `${meters} m` : `${meters / 1000} km`;
}

const km = (meters: number) => (meters / 1000).toFixed(1);

function fmtMin(mins: number | null | undefined): string {
  if (mins == null) return "N/A";
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * VO2max against the Fitness page's own reference (the engine's FRIEND
 * table), so the coach rates it the way the page does. Empty without an age:
 * the raw value is then all there is to say.
 */
function describeVo2maxReference(
  value: number,
  profile: { age?: number | null; sex?: string | null } | null | undefined,
): string {
  const ref = computeFitnessAge({
    vo2max: value,
    age: profile?.age,
    sex: profile?.sex,
  });
  if (!ref) return "";
  // The table ends at the 5th and 95th percentile.
  const percentile =
    ref.percentile <= 5
      ? "at or below the 5th percentile"
      : ref.percentile >= 95
        ? "at or above the 95th percentile"
        : `percentile ${ref.percentile}`;
  const quarter = {
    above: "top quarter",
    average: "middle half",
    below: "bottom quarter",
  }[ref.level];
  return ` (${percentile} of the FRIEND reference for this age and sex, ${quarter}; reference median ${ref.reference.median.toFixed(1)}, middle half ${ref.reference.p25.toFixed(1)}-${ref.reference.p75.toFixed(1)}; fitness age ${ref.fitnessAge})`;
}

/**
 * Describe the acute:chronic ratio WITHOUT a risk band.
 *
 * The sweet-spot/danger banding this replaced has no evidential basis:
 * Impellizzeri et al. (Sports Med 51:581, 2021) reproduced the published
 * injury association after substituting random numbers for chronic load
 * (OR 2.45 real versus 1.16-2.07 random), and Lolli et al. (BJSM 53:921,
 * 2019) show the numerator is contained in its own denominator. The ratio
 * is reported as a direction of travel, read next to the absolute chronic
 * load, because the same ratio on a low base is a different event from the
 * same ratio on a high one.
 */
function describeAcwr(acwr: number, chronicLoad: number | null): string {
  const direction =
    acwr > 1.15
      ? "this week above the recent norm"
      : acwr < 0.85
        ? "this week below the recent norm"
        : "this week in line with the recent norm";
  return chronicLoad != null
    ? `${direction}, on a 21-day base of ${chronicLoad.toFixed(1)}/day`
    : direction;
}

function statusFor(value: unknown): "available" | "unavailable" {
  if (value == null) return "unavailable";
  if (typeof value === "string" && value === "") return "unavailable";
  return "available";
}

function numericOrNull(value: number | null | undefined): number | null {
  return value == null ? null : value;
}

function stringOrUnavailable(value: string | null | undefined): string {
  return value == null || value === "" ? "unavailable" : value;
}

// ---------------------------------------------------------------------------
// Main context builder
// ---------------------------------------------------------------------------

/**
 * Gathers the athlete's Garmin data from the database and formats it as a
 * concise structured-text summary that can be injected into the LLM system
 * prompt.  Returns an empty string if there is no data at all.
 */
export async function buildDataContext(
  db: DB,
  userId: string,
  options?: { message?: string },
): Promise<string> {
  const intent = detectAggregateIntent(options?.message ?? "");
  const runDetailIntent = detectRunDetailIntent(options?.message ?? "");
  const recentWindowMs = intent.windowDays * 86_400_000;
  const recentLimit = intent.activityLimit;

  // YTD window — always queried (lean projection) so the LLM can answer
  // aggregate questions even when intent detection misses.
  const yearStart = new Date(new Date().getFullYear(), 0, 1);

  // Parallel queries -------------------------------------------------------
  const [
    metrics14,
    activities10,
    profile,
    latestReadiness,
    vo2Estimates,
    metrics30,
    journal7,
    interventions10,
    advancedMetrics42,
    baselines,
    activitiesYtd,
    metrics90,
    strengthSets,
    findings,
    runOverview,
    population,
  ] = await Promise.all([
    // Last 14 days of daily metrics
    db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(14)),
      ),
      orderBy: desc(DailyMetric.date),
      limit: 14,
    }) as Promise<(typeof DailyMetric.$inferSelect)[]>,

    // Recent activities — window widens to 365d / 500 rows when the user
    // asks an aggregate question (see detectAggregateIntent above).
    // Exclude heavy jsonb columns (`laps`, `rawGarminData`) that are
    // never read when building the prompt; keep `hrZoneMinutes` which
    // is used by the Zones section.
    db.query.Activity.findMany({
      where: and(
        eq(Activity.userId, userId),
        gte(Activity.startedAt, new Date(Date.now() - recentWindowMs)),
      ),
      orderBy: desc(Activity.startedAt),
      limit: recentLimit,
      columns: { laps: false, rawGarminData: false },
    }) as Promise<(typeof Activity.$inferSelect)[]>,

    // Profile
    db.query.Profile.findFirst({
      where: eq(Profile.userId, userId),
    }) as Promise<typeof Profile.$inferSelect | undefined>,

    // Latest readiness score
    db.query.ReadinessScore.findFirst({
      where: eq(ReadinessScore.userId, userId),
      orderBy: desc(ReadinessScore.date),
    }) as Promise<typeof ReadinessScore.$inferSelect | undefined>,

    // Recent VO2max estimates — we pick best by source priority below
    db.query.VO2maxEstimate.findMany({
      where: eq(VO2maxEstimate.userId, userId),
      orderBy: desc(VO2maxEstimate.date),
      limit: 30,
    }) as Promise<(typeof VO2maxEstimate.$inferSelect)[]>,

    // 30-day activities for zone distribution
    db.query.Activity.findMany({
      where: and(
        eq(Activity.userId, userId),
        gte(Activity.startedAt, new Date(Date.now() - 30 * 86_400_000)),
      ),
      orderBy: desc(Activity.startedAt),
      limit: 30,
    }) as Promise<(typeof Activity.$inferSelect)[]>,

    // 7 days of journal entries
    db.query.JournalEntry.findMany({
      where: and(
        eq(JournalEntry.userId, userId),
        gte(JournalEntry.date, localIsoDay(7)),
      ),
      orderBy: desc(JournalEntry.date),
      limit: 7,
    }) as Promise<(typeof JournalEntry.$inferSelect)[]>,

    // Last 10 interventions
    db.query.Intervention.findMany({
      where: eq(Intervention.userId, userId),
      orderBy: desc(Intervention.date),
      limit: 10,
    }) as Promise<(typeof Intervention.$inferSelect)[]>,

    // Latest advanced metrics (last 42 days for CTL/ATL/TSB history)
    db.query.AdvancedMetric.findMany({
      where: and(
        eq(AdvancedMetric.userId, userId),
        gte(AdvancedMetric.date, localIsoDay(42)),
      ),
      orderBy: desc(AdvancedMetric.date),
      limit: 42,
    }) as Promise<(typeof AdvancedMetric.$inferSelect)[]>,

    // Athlete baselines
    db.query.AthleteBaseline.findMany({
      where: eq(AthleteBaseline.userId, userId),
    }) as Promise<(typeof AthleteBaseline.$inferSelect)[]>,

    // Year-to-date activities — always queried with a lean projection so
    // the LLM can answer aggregate questions ("all my runs this year",
    // "annual report", etc.) even when intent detection misses. The
    // summary section only reads sport / start / duration / distance,
    // so we select just those columns to avoid hydrating large jsonb
    // payloads (`laps`, `hrZoneMinutes`, `rawGarminData`) on every
    // chat request.
    db.query.Activity.findMany({
      where: and(
        eq(Activity.userId, userId),
        gte(Activity.startedAt, yearStart),
      ),
      orderBy: desc(Activity.startedAt),
      limit: 1000,
      columns: {
        sportType: true,
        startedAt: true,
        durationMinutes: true,
        distanceMeters: true,
      },
    }) as Promise<
      Pick<
        typeof Activity.$inferSelect,
        "sportType" | "startedAt" | "durationMinutes" | "distanceMeters"
      >[]
    >,

    // 90 days of daily metrics — wider window than metrics14, needed by
    // NightSignal (7 confirmed prior nights to warm up), the HRV baseline
    // band (60-day window, anchored up to 6 days behind today), and the
    // Sleep Regularity Index (14+ valid consecutive-night pairs).
    db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(90)),
      ),
      orderBy: desc(DailyMetric.date),
      limit: 90,
    }) as Promise<(typeof DailyMetric.$inferSelect)[]>,

    // Strength sets logged in the add-on. Garmin records that a strength
    // session happened but nothing about its content, so without these the
    // coach sees "Krafttraining, 45min" and knows nothing about what was
    // trained. The whole log, oldest first: records are all-time, and the
    // coach must quote the same ones the Kraft page shows.
    // ponytail: unbounded read of six small columns — a few thousand rows a
    // year. Keep records in a table if the log ever gets slow to load here.
    db
      .select({
        performedAt: StrengthSet.performedAt,
        exerciseId: StrengthSet.exerciseId,
        reps: StrengthSet.reps,
        weightKg: StrengthSet.weightKg,
        durationSeconds: StrengthSet.durationSeconds,
        rpe: StrengthSet.rpe,
        // Set for the athlete's own exercises, which the catalogue in
        // @acme/engine cannot name or classify.
        customName: CustomExercise.name,
        customPattern: CustomExercise.pattern,
      })
      .from(StrengthSet)
      .leftJoin(
        CustomExercise,
        sql`'custom-' || ${CustomExercise.id}::text = ${StrengthSet.exerciseId}`,
      )
      .where(eq(StrengthSet.userId, userId))
      .orderBy(
        asc(StrengthSet.performedAt),
        asc(StrengthSet.createdAt),
        asc(StrengthSet.setIndex),
      ) as Promise<
      {
        performedAt: Date;
        exerciseId: string;
        reps: number;
        weightKg: number | null;
        durationSeconds: number | null;
        rpe: number | null;
        customName: string | null;
        customPattern: string | null;
      }[]
    >,

    // The two v3 views the athlete looks at most, computed by the same code
    // as the pages (Heute and Laufen) so the coach never quotes a different
    // number. Extras: if one fails, the rest of the context still stands.
    loadFindings(db, userId).catch(() => null),
    loadRunOverview(db, userId, 12).catch(() => null),
    loadPopulationReference(db, userId).catch(() => null),
  ]);

  const humanizedActivities10 = humanizeActivities(activities10);
  const humanizedMetrics30 = humanizeActivities(metrics30);

  // Pick the best VO2max estimate using the same source priority as the UI
  // hero card (Garmin Firstbeat > pace+HR > Cooper > UTH). The picker lives
  // in `./vo2max.ts` so the AI coach narrative stays aligned with the
  // /fitness dashboard's "Current VO2max" number (#154).
  const latestVo2 = pickBestVO2maxEstimate(vo2Estimates);

  // Early exit if no data at all (including YTD activities for users whose
  // recent window is empty but who have older history this year). Surface
  // what is missing per category so the coach can say *why* rather than
  // emit a single bare "no data" line — distinguishing a genuinely empty
  // account from an unsynced/under-computed pipeline.
  if (
    !profile &&
    metrics14.length === 0 &&
    activities10.length === 0 &&
    activitiesYtd.length === 0
  ) {
    return [
      "## Data Availability",
      "No athlete data is available yet — nothing has been synced or computed for this account.",
      "- Profile: none",
      "- Daily metrics (HRV/Body Battery/CTL inputs): none in the last 14 days",
      "- Activities: none (recent or year-to-date)",
      "- Advanced metrics (CTL/ATL/TSB/Ramp Rate): none",
      "- Readiness score: none",
      "Tell the athlete that no data has reached the system yet: the Garmin account may not have completed its first sync, or the add-on's sync/metrics-compute services have not run. Ask them to confirm Garmin sync has run (check the add-on logs). Do not speculate about fitness or training with no data.",
    ].join("\n");
  }

  const todayMetric = metrics14[0];
  const latestAdvMetric = advancedMetrics42[0];
  const tz = resolveTimezone(profile?.timezone);
  const todayIso = todayInTimezone(tz);
  // Data freshness: "today's metrics" are the NEWEST daily_metric row, which
  // can be a day or more old when sync is behind. Without this the coach
  // presents a stale Body Battery / HRV as if it were "now". We compute it
  // once here and reuse it in both the JSON freshness block and section 3.1.
  const todayMetricDate = todayMetric?.date ?? null;
  const todayMetricIsToday = todayMetricDate === todayIso;
  const stalenessHours =
    todayMetricDate == null
      ? null
      : Math.max(
          0,
          // Both are YYYY-MM-DD; compare against today's calendar day.
          Math.round(
            (Date.now() - new Date(`${todayMetricDate}T12:00:00Z`).getTime()) /
              3_600_000,
          ),
        );
  const asOfDate =
    latestReadiness?.date ??
    todayMetric?.date ??
    latestAdvMetric?.date ??
    latestVo2?.date ??
    localIsoDay(0);
  const readinessZone = latestReadiness?.zone ?? "unavailable";
  const latestVo2Value = latestVo2?.value ?? profile?.vo2maxRunning;

  // ACWR — computed once here (calendar-day aggregate, per computeACWR's
  // documented input contract) and reused below in the Training Load
  // section, so the JSON block and the prose never disagree.
  const acwrWindow = aggregateDailyLoads(
    humanizedActivities10.slice(0, 10),
    28,
    profile?.timezone,
  );
  const acwrResult = computeACWR(acwrWindow.dailyLoadsRecent);

  // NightSignal — needs nights OLDEST FIRST; metrics90 is fetched newest
  // first.
  const nightsChrono = [...metrics90].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const nightSignal = getLatestNightSignal(nightsChrono);

  // HRV baseline (M7 vs 60-day B±SWC band) and the HRV x RHR quadrant —
  // both read the same 90-day history, "as of" the most recent day we have.
  const hrvHistory: HrvRhrDailyPoint[] = metrics90.map((m) => ({
    date: m.date,
    hrv: m.hrv,
    restingHr: m.restingHr,
  }));
  const hrvAsOfDate = metrics90[0]?.date ?? asOfDate;
  const hrvBaselineResult = computeHrvBaselineStatus(hrvHistory, hrvAsOfDate);
  const hrvQuadrantResult = classifyHrvRhrQuadrant(hrvHistory, hrvAsOfDate);

  // Sleep Regularity Index (Phillips et al. 2017) — the best-evidenced
  // single sleep measure in this engine (Windred et al. 2024, UK Biobank).
  const sleepRegularityResult = computeSleepRegularityIndex(metrics90);

  // Adaptive race prediction — reuses the YTD activity fetch already made
  // above (same sportType/startedAt/durationMinutes/distanceMeters shape
  // as RaceEffortInput) rather than issuing another query.
  const racePrediction = predictRaceTimesAdaptive(activitiesYtd, new Date());
  const racePrediction10k =
    "predictions" in racePrediction
      ? (racePrediction.predictions.find((p) => p.distance === "10K") ?? null)
      : null;

  const metricContext = {
    as_of_date: asOfDate,
    readiness_zone: readinessZone,
    readiness: numericOrNull(latestReadiness?.score),
    readiness_status: statusFor(latestReadiness?.score),
    hrv: numericOrNull(todayMetric?.hrv),
    hrv_status: statusFor(todayMetric?.hrv),
    sleep_score: numericOrNull(todayMetric?.sleepScore),
    sleep_score_status: statusFor(todayMetric?.sleepScore),
    total_sleep_minutes: numericOrNull(todayMetric?.totalSleepMinutes),
    total_sleep_minutes_status: statusFor(todayMetric?.totalSleepMinutes),
    stress_score: numericOrNull(todayMetric?.stressScore),
    stress_score_status: statusFor(todayMetric?.stressScore),
    resting_hr: numericOrNull(todayMetric?.restingHr),
    resting_hr_status: statusFor(todayMetric?.restingHr),
    // Two different questions: how depleted is the athlete right now, and how
    // far down did they go today. Passing only the trough made every morning
    // read as critically drained, because body battery recharges overnight and
    // the day's low is whatever it was before waking.
    body_battery: numericOrNull(todayMetric?.bodyBatteryEnd),
    body_battery_status: statusFor(todayMetric?.bodyBatteryEnd),
    body_battery_low: numericOrNull(todayMetric?.bodyBatteryLow),
    body_battery_low_status: statusFor(todayMetric?.bodyBatteryLow),
    body_battery_high: numericOrNull(todayMetric?.bodyBatteryHigh),
    body_battery_high_status: statusFor(todayMetric?.bodyBatteryHigh),
    spo2: numericOrNull(todayMetric?.spo2),
    spo2_status: statusFor(todayMetric?.spo2),
    respiration_rate: numericOrNull(todayMetric?.respirationRate),
    respiration_rate_status: statusFor(todayMetric?.respirationRate),
    garmin_training_readiness: numericOrNull(
      todayMetric?.garminTrainingReadiness,
    ),
    garmin_training_readiness_status: statusFor(
      todayMetric?.garminTrainingReadiness,
    ),
    garmin_training_load: numericOrNull(todayMetric?.garminTrainingLoad),
    garmin_training_load_status: statusFor(todayMetric?.garminTrainingLoad),
    garmin_training_status: stringOrUnavailable(
      todayMetric?.garminTrainingStatus,
    ),
    garmin_training_status_status: statusFor(todayMetric?.garminTrainingStatus),
    ctl: numericOrNull(latestAdvMetric?.ctl),
    ctl_status: statusFor(latestAdvMetric?.ctl),
    atl: numericOrNull(latestAdvMetric?.atl),
    atl_status: statusFor(latestAdvMetric?.atl),
    tsb: numericOrNull(latestAdvMetric?.tsb),
    tsb_status: statusFor(latestAdvMetric?.tsb),
    acwr: numericOrNull(latestAdvMetric?.acwr),
    acwr_status: statusFor(latestAdvMetric?.acwr),
    ramp_rate: numericOrNull(latestAdvMetric?.rampRate),
    ramp_rate_status: statusFor(latestAdvMetric?.rampRate),
    vo2max: numericOrNull(latestVo2Value),
    vo2max_status: statusFor(latestVo2Value),
    // Absolute chronic (28-day) load backing the ACWR ratio — read it
    // alongside `acwr`, never alone (see grounding rules).
    acwr_chronic_load: numericOrNull(acwrResult.chronicLoad),
    acwr_chronic_load_status: statusFor(acwrResult.chronicLoad),
    // NightSignal: deviation of last night's resting HR from this athlete's
    // own baseline, never an illness diagnosis.
    night_signal_state: nightSignal?.state ?? null,
    night_signal_status: statusFor(nightSignal?.state),
    night_signal_deviation_bpm: numericOrNull(nightSignal?.deviationBpm),
    // HRV: this week's 7-day mean (M7) vs the athlete's own 60-day B±SWC
    // band, and the HRV x RHR quadrant (Buchheit 2014).
    hrv_baseline_position: hrvBaselineResult.value?.position ?? null,
    hrv_baseline_status: statusFor(hrvBaselineResult.value?.position),
    hrv_rhr_quadrant: hrvQuadrantResult.value?.quadrant ?? null,
    hrv_rhr_quadrant_status: statusFor(hrvQuadrantResult.value?.quadrant),
    // Sleep Regularity Index (-100..100, Phillips et al. 2017).
    sleep_regularity_index: numericOrNull(sleepRegularityResult.value?.sri),
    sleep_regularity_index_status: statusFor(sleepRegularityResult.value?.sri),
    // Adaptive race prediction — best-recorded pace, not a confirmed race.
    race_prediction_10k: racePrediction10k?.predictedFormatted ?? null,
    race_prediction_10k_status: statusFor(
      racePrediction10k?.predictedFormatted,
    ),
    race_prediction_method:
      "predictions" in racePrediction ? racePrediction.model.method : null,
    race_prediction_method_status: statusFor(
      "predictions" in racePrediction ? racePrediction.model.method : null,
    ),
  };

  const sections: string[] = [
    [
      "## Metric Availability JSON",
      'Only quote metric numbers that appear in this JSON. If a *_status field is unavailable, say "I don\'t have that data yet" for that metric.',
      "```json",
      JSON.stringify(metricContext, null, 2),
      "```",
    ].join("\n"),
  ];

  // Data freshness notice (A2): the JSON's readiness/hrv/body_battery values
  // read the NEWEST daily_metric row, which lags behind today when Garmin
  // sync hasn't produced a row for the current calendar day. Surface the age
  // explicitly so the coach never presents a stale metric as "now", and so
  // it can explain an absent "today" metrics row as a sync-in-progress state
  // rather than as "no data".
  {
    if (todayMetric) {
      sections.push(
        [
          "## Data Freshness",
          todayMetricIsToday
            ? `- Latest daily metrics are from today (${todayIso}) — current.`
            : `- Latest daily metrics are from ${todayMetricDate ?? "unknown"} (NOT today ${todayIso}). The Garmin sync may be behind. Do NOT present body_battery/HRV/readiness from this row as "current/now"; instead say they are from ${todayMetricDate ?? "an earlier day"} and that newer values may arrive after the next sync.`,
          ...(stalenessHours != null && !todayMetricIsToday
            ? [
                `- Approximate staleness: ~${stalenessHours}h since that row was written.`,
              ]
            : []),
        ].join("\n"),
      );
    }
  }

  // RAG / coach memory (spec 007): for aggregate / long-range questions, pull
  // semantically relevant historical summaries + a deterministic year rollup
  // and inject them up front so multi-year questions are grounded. Gated and
  // best-effort — a miss never blocks the turn. Only runs for aggregate intent
  // so recent precise questions stay fast (no extra embedding round-trip).
  if (intent.isAggregate && isMemoryEnabled()) {
    try {
      const retrieval = await retrieveHistory(userId, options?.message ?? "");
      const historyBlock = renderHistoryBlock(retrieval);
      if (historyBlock) sections.push(historyBlock);
    } catch {
      // Memory is best-effort; answer from the recent context alone.
    }
  }

  // 1. Athlete Profile -----------------------------------------------------
  {
    const lines: string[] = ["## Athlete Profile"];
    if (profile) {
      if (profile.age) lines.push(`- Age: ${profile.age}`);
      if (profile.massKg) lines.push(`- Weight: ${profile.massKg} kg`);
      if (profile.sex) lines.push(`- Sex: ${profile.sex}`);
      if (profile.maxHr) lines.push(`- Max HR: ${profile.maxHr} bpm`);
      if (profile.restingHrBaseline)
        lines.push(
          `- Resting HR baseline: ${Math.round(profile.restingHrBaseline)} bpm`,
        );
      if (profile.experienceLevel)
        lines.push(`- Experience: ${profile.experienceLevel}`);
      if (
        profile.goals &&
        Array.isArray(profile.goals) &&
        profile.goals.length > 0
      )
        lines.push(
          `- Goals: ${profile.goals.map((g) => `${prettySport(g.sport)} ${g.goalType}${g.target ? ` (${g.target})` : ""}`).join("; ")}`,
        );
    }
    if (latestVo2) {
      lines.push(
        `- VO2max: ${latestVo2.value.toFixed(1)} ml/kg/min${describeVo2maxReference(latestVo2.value, profile)} [${prettySport(latestVo2.sport)}]`,
      );
    } else if (profile?.vo2maxRunning) {
      lines.push(
        `- VO2max (profile): ${profile.vo2maxRunning.toFixed(1)} ml/kg/min${describeVo2maxReference(profile.vo2maxRunning, profile)}`,
      );
    }
    // Health information
    if (profile) {
      if (profile.heightCm) lines.push(`- Height: ${profile.heightCm} cm`);
      if (profile.lactateThreshold)
        lines.push(`- Lactate Threshold HR: ${profile.lactateThreshold} bpm`);
      if (profile.functionalThresholdPower)
        lines.push(`- FTP: ${profile.functionalThresholdPower} W`);
      if (profile.hrvBaseline)
        lines.push(`- HRV baseline: ${Math.round(profile.hrvBaseline)} ms`);
      if (profile.sleepBaseline)
        lines.push(
          `- Sleep baseline: ${Math.round(profile.sleepBaseline)} min`,
        );

      const conditions = profile.healthConditions;
      if (conditions && conditions.length > 0)
        lines.push(`- Health conditions: ${conditions.join(", ")}`);

      const injuries = profile.currentInjuries as
        | {
            bodyPart: string;
            severity: string;
            since?: string;
            notes?: string;
          }[]
        | null;
      if (injuries && injuries.length > 0)
        lines.push(
          `- Current injuries: ${injuries.map((i) => `${i.bodyPart} (${i.severity}${i.since ? `, since ${i.since}` : ""}${i.notes ? ` — ${i.notes}` : ""})`).join("; ")}`,
        );

      if (profile.medications)
        lines.push(`- Medications: ${profile.medications}`);
      if (profile.allergies)
        lines.push(`- Allergies/sensitivities: ${profile.allergies}`);
    }
    sections.push(lines.join("\n"));
  }

  // 2. Training Load -------------------------------------------------------
  // IMPORTANT: Training-load math (CTL/ATL/ACWR/consecutive hard days)
  // must use a stable short window regardless of aggregate intent — the
  // recent-activities query widens to 365d/500 rows when the user asks
  // "this year" etc., but that would silently change CTL/ATL based on
  // the user's wording. Slice to the latest 10 sessions for these
  // calculations to preserve prior behavior.
  {
    const recentForLoad = humanizedActivities10.slice(0, 10);
    const strainScores = recentForLoad.map(
      (a) => a.strainScore ?? computeStrainScore(a.trimpScore ?? 0),
    );
    const hardDays = countConsecutiveHardDays(strainScores);

    // Single source of truth: prefer the stored advanced_metric values, which
    // the addon computes over the full daily series with the SAME engine
    // algorithm the /training and /insights charts use. Falling back to a
    // live 10-session engine compute only when the addon has not populated
    // advanced_metric yet keeps the coach working on fresh installs. This
    // prevents the coach prompt from carrying two contradictory CTL/ATL/ACWR
    // figures (stored JSON vs recomputed prose).
    const stored = latestAdvMetric;
    const storedCtl = stored?.ctl ?? null;
    const storedAtl = stored?.atl ?? null;
    const storedTsb = stored?.tsb ?? null;
    const hasStoredLoads =
      storedCtl != null && storedAtl != null && storedTsb != null;
    const fallback = computeTrainingLoads([...strainScores].reverse());
    const ctl = hasStoredLoads ? storedCtl : fallback.ctl;
    const atl = hasStoredLoads ? storedAtl : fallback.atl;
    const tsb = hasStoredLoads ? storedTsb : fallback.tsb;
    const rampRate =
      hasStoredLoads && stored?.rampRate != null
        ? stored.rampRate
        : fallback.rampRate;
    // computeACWR needs per-CALENDAR-DAY aggregates (zero-padded, most
    // recent first), not one entry per activity — `strainScores` above is
    // per-activity and only used for the CTL/ATL/hard-days fallback.
    // `acwrResult` (computed once, near the top of this function, from the
    // same 10-session window) is reused here so the JSON block and this
    // prose line never disagree; null below the 14-day quorum rather than
    // guessing — this short 10-activity window rarely clears it, so the
    // stored `advanced_metric.acwr` value is almost always what's shown.
    const acwr =
      hasStoredLoads && stored?.acwr != null ? stored.acwr : acwrResult.ratio;

    const lines: string[] = ["## Training Load"];
    lines.push(`- CTL (Fitness): ${ctl.toFixed(1)}`);
    lines.push(`- ATL (Fatigue): ${atl.toFixed(1)}`);
    lines.push(`- TSB (Form): ${tsb.toFixed(1)}`);
    lines.push(`- Ramp Rate: ${rampRate.toFixed(1)} pts/week`);
    lines.push(
      acwr != null
        ? `- ACWR: ${acwr.toFixed(2)} (${describeAcwr(acwr, acwrResult.chronicLoad)})`
        : "- ACWR: insufficient daily history (needs 14+ days)",
    );
    lines.push(`- Consecutive hard days: ${hardDays}`);
    sections.push(lines.join("\n"));
  }

  // 3. Recent Activities ---------------------------------------------------
  if (humanizedActivities10.length > 0) {
    const windowLabel = intent.isAggregate
      ? `Last ${intent.windowDays} Days, up to ${intent.activityLimit} sessions`
      : "Last 14 Days";
    const lines: string[] = [`## Recent Activities (${windowLabel})`];
    for (const a of humanizedActivities10) {
      const dur = Math.round(a.durationMinutes);
      const hr = a.avgHr ? `HR ${a.avgHr}` : "no HR";
      const strain =
        a.strainScore != null ? `strain ${a.strainScore.toFixed(1)}` : "";
      const dist =
        a.distanceMeters != null
          ? `${(a.distanceMeters / 1000).toFixed(1)}km`
          : "";
      const when = a.startedAt ? dayInTimezone(new Date(a.startedAt)) : "";
      lines.push(
        `- ${when ? `${when} ` : ""}${a.sportTypeLabel}: ${dur}min${dist ? `, ${dist}` : ""}, ${hr}${strain ? `, ${strain}` : ""}`,
      );
    }
    // Running-efficiency snapshot for the most recent run-like sessions so
    // cadence/SPM and form questions can be answered immediately without the
    // full opt-in digest of 3c. From the already-fetched typed columns.
    const runLike = humanizedActivities10
      .slice(0, 4)
      .filter((a) => (a.sportType ?? "").toLowerCase().includes("run"));
    if (runLike.length > 0) {
      lines.push("");
      lines.push("- Running form (recent runs):");
      for (const a of runLike) {
        const when = a.startedAt ? dayInTimezone(new Date(a.startedAt)) : "";
        const cad =
          a.avgCadence != null
            ? `${Math.round(a.avgCadence)} spm`
            : "no cadence";
        const gct =
          a.avgGroundContactTime != null
            ? `GCT ${Math.round(a.avgGroundContactTime)}ms`
            : "";
        const pace =
          a.avgPaceSecPerKm != null ? `${fmtPace(a.avgPaceSecPerKm)}/km` : "";
        lines.push(
          `  - ${when ? `${when} ` : ""}${cad}${pace ? `, ${pace}` : ""}${gct ? `, ${gct}` : ""}`,
        );
      }
    }
    sections.push(lines.join("\n"));
  }

  // 3.1 Today's Training ---------------------------------------------------
  // A true "today" window (this calendar day in the athlete's timezone),
  // distinct from the 14-day recent window. Without it the coach can only
  // see the most recent synced session and cannot answer "wie war der Lauf
  // heute" when the session is a day old — it would report a stale activity
  // as if it happened today. This section separates "trained today" from
  // "trained recently".
  {
    const todaysSessions = humanizedActivities10.filter(
      (a) =>
        a.startedAt && dayInTimezone(new Date(a.startedAt), tz) === todayIso,
    );
    const lines: string[] = [`## Today's Training (${todayIso})`];
    if (todaysSessions.length > 0) {
      let totalMinutes = 0;
      for (const a of todaysSessions) {
        const dur = Math.round(a.durationMinutes);
        totalMinutes += dur;
        const hr = a.avgHr ? `HR ${a.avgHr}` : "no HR";
        const strain =
          a.strainScore != null ? `strain ${a.strainScore.toFixed(1)}` : "";
        const dist =
          a.distanceMeters != null
            ? `${(a.distanceMeters / 1000).toFixed(1)}km`
            : "";
        const t = a.startedAt
          ? new Date(a.startedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })
          : "";
        lines.push(
          `- ${a.sportTypeLabel}${t ? ` ${t}` : ""}: ${dur}min${dist ? `, ${dist}` : ""}, ${hr}${strain ? `, ${strain}` : ""}`,
        );
      }
      lines.push(
        `- Total today: ${totalMinutes} min across ${todaysSessions.length} session(s)`,
      );
    } else {
      lines.push(
        "- No activity recorded for today. This does NOT mean the athlete rested — a session today may simply not be synced yet (add-on syncs on an interval). If asked whether today's run was good, say you have no synced session for today and that today's activity may still be pending sync — do not assume rest or judge an unsynced run.",
      );
    }
    sections.push(lines.join("\n"));
  }

  // 3a. Strength Training — movement pattern coverage ---------------------
  // Garmin's strength tracking records the session but not its content, so
  // sets are logged in the add-on. Without this section the coach sees
  // "Krafttraining, 45min, HR 112" and has nothing to reason about, which is
  // exactly the shape of gap it would otherwise fill with invention.
  {
    const STRENGTH_WINDOW_DAYS = 14;
    const STRENGTH_SESSIONS_SHOWN = 6;
    const coverage = computeCoverage(
      strengthSets.map((set) =>
        set.customName == null
          ? set
          : { ...set, pattern: set.customPattern as MovementPattern | null },
      ),
      {
        windowDays: STRENGTH_WINDOW_DAYS,
        staleAfterDays: 10,
      },
    );
    const garminStrengthSessions = humanizedActivities10.filter((a) =>
      (a.sportType ?? "").toLowerCase().includes("strength"),
    ).length;

    if (strengthSets.length === 0) {
      // Say so explicitly when Garmin shows strength sessions but nothing was
      // logged — silence here reads as "no strength training at all".
      if (garminStrengthSessions > 0) {
        sections.push(
          [
            "## Strength Training (Movement Patterns)",
            `- ${garminStrengthSessions} strength session(s) recorded by Garmin in the recent window, but NO sets, reps or weights are logged.`,
            "- You therefore do not know what was trained. Do not guess at exercises, loads or pattern coverage; say the log is empty and that logging sets in the add-on would let you assess coverage.",
          ].join("\n"),
        );
      }
    } else {
      const lines: string[] = [
        `## Strength Training (Movement Patterns, Last ${STRENGTH_WINDOW_DAYS} Days)`,
        "- Source: the strength log in the add-on (page Kraft). Sets are typed in by the athlete or imported from sets recorded on the watch; a Garmin strength activity without such sets contributes only duration and HR.",
        `- Window ${coverage.windowStart} to ${coverage.asOf}: ${coverage.trainingDays} training day(s), ${coverage.patterns.reduce((sum, patternRow) => sum + patternRow.sets, 0)} sets`,
        `- Pattern coverage: ${coverage.coveredCount}/9`,
      ];
      if (coverage.missing.length > 0) {
        lines.push(
          `- Not trained in window: ${coverage.missing.map((patternKey) => PATTERN_LABELS[patternKey]).join(", ")}`,
        );
      }
      if (coverage.stalePatterns.length > 0) {
        lines.push(
          `- Stale (>${coverage.staleAfterDays} days): ${coverage.stalePatterns
            .map((patternKey) => {
              const row = coverage.patterns.find(
                (candidate) => candidate.pattern === patternKey,
              );
              return `${PATTERN_LABELS[patternKey]} (${row?.daysSince ?? "?"}d ago)`;
            })
            .join(", ")}`,
        );
      }
      if (coverage.unclassifiedSets > 0) {
        lines.push(
          `- ${coverage.unclassifiedSets} set(s) could not be mapped to a movement pattern.`,
        );
      }
      lines.push("- Per pattern:");
      for (const row of coverage.patterns) {
        const last =
          row.daysSince == null
            ? "never logged"
            : row.daysSince === 0
              ? "today"
              : `${row.daysSince}d ago`;
        lines.push(
          `  - ${row.label}: ${row.covered ? `${row.sets} sets on ${row.days} day(s)` : "not in window"}, last ${last}`,
        );
      }

      // What was done, session by session, and where each lift stands —
      // the numbers of the Kraft page, so the coach can reason about
      // progression and the next session instead of only about coverage.
      const nameOf = (set: (typeof strengthSets)[number]) =>
        findExercise(set.exerciseId)?.name ?? set.customName ?? set.exerciseId;
      const byDay = new Map<string, Map<string, string[]>>();
      const byExercise = new Map<string, typeof strengthSets>();
      for (const set of strengthSets) {
        const day = set.performedAt.toISOString().slice(0, 10);
        const exercises = byDay.get(day) ?? new Map<string, string[]>();
        byDay.set(day, exercises);
        const load = set.weightKg != null ? `${set.weightKg}kg` : "";
        const done =
          set.durationSeconds != null
            ? `${load} ${set.durationSeconds}s`.trim()
            : load
              ? `${load} x ${set.reps}`
              : `${set.reps} reps`;
        const text = set.rpe != null ? `${done} (RPE ${set.rpe})` : done;
        exercises.set(nameOf(set), [
          ...(exercises.get(nameOf(set)) ?? []),
          text,
        ]);
        const sets = byExercise.get(set.exerciseId) ?? [];
        byExercise.set(set.exerciseId, sets);
        sets.push(set);
      }

      const recentDays = [...byDay.keys()]
        .sort()
        .reverse()
        .slice(0, STRENGTH_SESSIONS_SHOWN);
      lines.push(
        `- Last ${recentDays.length} logged session(s), newest first, every set as "weight x reps":`,
      );
      for (const day of recentDays) {
        const exercises = [...(byDay.get(day) ?? [])].map(
          ([name, sets]) => `${name}: ${sets.join(", ")}`,
        );
        lines.push(`  - ${day} — ${exercises.join(" | ")}`);
      }

      const standings = [...byExercise.values()]
        .flatMap((sets) => {
          const last = groupSessions(sets).at(-1);
          const first = sets[0];
          if (!last || !first || last.date < coverage.windowStart) return [];
          return [{ name: nameOf(first), last, records: computeRecords(sets) }];
        })
        .sort((a, b) => b.last.date.localeCompare(a.last.date));
      if (standings.length > 0) {
        lines.push(
          "- Per exercise trained in the window — all-time records from the log, then the latest session. e1RM is the app's estimated one-repetition maximum (Epley, from sets of up to 12 reps):",
        );
        for (const { name, last, records } of standings) {
          const parts: string[] = [];
          if (records.weight) {
            parts.push(
              `heaviest ${records.weight.weightKg}kg x ${records.weight.reps} (${records.weight.date})`,
            );
          }
          if (records.e1rm) {
            parts.push(
              `best e1RM ${records.e1rm.e1rmKg.toFixed(1)}kg from ${records.e1rm.weightKg}kg x ${records.e1rm.reps} (${records.e1rm.date})`,
            );
          }
          if (!records.weight && records.reps) {
            parts.push(`most reps ${records.reps.reps} (${records.reps.date})`);
          }
          const latest =
            last.e1rmKg != null
              ? `top ${last.topWeightKg}kg, e1RM ${last.e1rmKg.toFixed(1)}kg`
              : last.topWeightKg != null
                ? `top ${last.topWeightKg}kg`
                : `${last.totalReps} reps`;
          parts.push(`latest session ${last.date}: ${latest}`);
          lines.push(`  - ${name}: ${parts.join("; ")}`);
        }
      }
      sections.push(lines.join("\n"));
    }
  }

  // 3b. Year-To-Date Activity Summary -------------------------------------
  // Always-on aggregate so the LLM can answer "all my runs this year"
  // even when the user phrases it in a way intent detection misses.
  if (activitiesYtd.length > 0) {
    interface Agg {
      count: number;
      durationMin: number;
      distanceKm: number;
    }
    const bySport = new Map<string, Agg>();
    let totalCount = 0;
    let totalDurMin = 0;
    let totalDistKm = 0;
    for (const a of activitiesYtd) {
      totalCount += 1;
      totalDurMin += a.durationMinutes ?? 0;
      const distKm = a.distanceMeters != null ? a.distanceMeters / 1000 : 0;
      totalDistKm += distKm;
      const label = prettySport(a.sportType);
      const cur = bySport.get(label) ?? {
        count: 0,
        durationMin: 0,
        distanceKm: 0,
      };
      cur.count += 1;
      cur.durationMin += a.durationMinutes ?? 0;
      cur.distanceKm += distKm;
      bySport.set(label, cur);
    }
    const year = new Date().getFullYear();
    const lines: string[] = [`## Activity Summary (Year to Date, ${year})`];
    lines.push(
      `- Total: ${totalCount} activities, ${fmtMin(totalDurMin)}, ${totalDistKm.toFixed(1)}km`,
    );
    const ranked = [...bySport.entries()].sort(
      (a, b) => b[1].count - a[1].count,
    );
    for (const [sport, agg] of ranked) {
      lines.push(
        `- ${sport}: ${agg.count} sessions, ${fmtMin(agg.durationMin)}${agg.distanceKm > 0 ? `, ${agg.distanceKm.toFixed(1)}km` : ""}`,
      );
    }
    sections.push(lines.join("\n"));
  }

  // 3b2. Running overview — the Laufen page --------------------------------
  if (runOverview && runOverview.runs.length + runOverview.records.length > 0) {
    const lines: string[] = ["## Running Overview (page Laufen)"];
    const thisWeek = runOverview.weeks.at(-1);
    const before = runOverview.weekToDate;
    if (thisWeek) {
      lines.push(
        `- This week so far (Monday to today): ${km(thisWeek.distanceMeters)}km in ${thisWeek.runs} run(s), longest ${km(thisWeek.longestMeters)}km. The four weeks before, each cut at the same weekday: ${km(before.distance.min)}-${km(before.distance.max)}km, longest run ${km(before.longest.min)}-${km(before.longest.max)}km.`,
      );
    }
    lines.push(
      `- Distance per week, last ${runOverview.weeks.length} weeks, oldest first, the last one still running (km): ${runOverview.weeks.map((w) => km(w.distanceMeters)).join(", ")}`,
    );
    if (runOverview.records.length > 0) {
      lines.push(
        "- Best times, read from the laps of recorded runs — training efforts, not race results, and only as fine as the lap length:",
      );
      for (const record of runOverview.records) {
        const { allTime, recent } = record;
        if (!allTime) continue;
        const recentNote =
          recent && recent.id !== allTime.id
            ? `; best in the last ${runOverview.weeks.length} weeks ${fmtClock(recent.seconds)} (${recent.day})`
            : recent
              ? `; set within the last ${runOverview.weeks.length} weeks`
              : "";
        lines.push(
          `  - ${distanceLabel(record.distanceM)}: ${fmtClock(allTime.seconds)} (${allTime.day})${recentNote}`,
        );
      }
    }
    const lastRun = runOverview.runs.find((r) => r.efficiency != null);
    if (runOverview.medianEfficiency != null && lastRun?.efficiency != null) {
      lines.push(
        `- Aerobic efficiency (metres per minute per heartbeat, higher = more pace for the same pulse): median of the last ${runOverview.weeks.length} weeks ${runOverview.medianEfficiency.toFixed(2)}, latest run ${lastRun.efficiency.toFixed(2)} (${lastRun.day})`,
      );
    }
    sections.push(lines.join("\n"));
  }

  // 3c. Concrete run detail (opt-in) ---------------------------------------
  // When the question targets an individual session — splits, cadence/SPM,
  // running form, HR drift, minute-by-minute HR — render the full digest for
  // the most recent qualifying activity rather than only the summary line
  // from 1/3a. The digest is deterministic data (packages/api/src/lib/
  // run-digest.ts); the LLM only analyses it. Deterministic detection, so it
  // works identically on any OpenAI-compatible backend.
  if (runDetailIntent.wantsRunDetail && humanizedMetrics30.length > 0) {
    // Resolve the named run ("am sonntag", "vom 06.09.", "sonntagslauf") to a
    // target calendar day in the athlete's timezone; otherwise fall back to
    // the most recent session.
    const target = parseRunTarget(options?.message ?? "", profile?.timezone);

    // When a specific day is named, restrict candidates to sessions whose
    // start falls on that calendar day (in the athlete's timezone). Otherwise
    // consider the whole 30-day window.
    const candidates =
      target.type === "latest"
        ? humanizedMetrics30
        : humanizedMetrics30.filter(
            (a) => dayInTimezone(a.startedAt, profile?.timezone) === target.day,
          );

    // Prefer the most recent run; if none on the target day, fall back to the
    // most recent activity of any kind on that day, else the newest run, else
    // the newest activity (see selectMostRecentRun).
    const recentForDigest = selectMostRecentRun(candidates, humanizedMetrics30);

    if (recentForDigest) {
      const wantsPerMinute = detectPerMinuteWanted(options?.message ?? "");
      const source = await db.query.Activity.findFirst({
        where: and(
          eq(Activity.userId, userId),
          eq(Activity.id, recentForDigest.id),
        ),
      });

      if (source) {
        const rawByEndpoint = new Map<string, unknown>();
        if (source.garminActivityId) {
          const rawRows = await db
            .select({
              endpoint: GarminRaw.endpoint,
              payload: GarminRaw.payload,
            })
            .from(GarminRaw)
            .where(
              and(
                eq(GarminRaw.userId, userId),
                eq(GarminRaw.scopeKey, source.garminActivityId),
                inArray(GarminRaw.endpoint, [
                  "activity_hr_zones",
                  "activity_details",
                ]),
              ),
            );
          for (const r of rawRows) rawByEndpoint.set(r.endpoint, r.payload);
        }

        const perMinute = wantsPerMinute
          ? parsePerMinuteSeries(rawByEndpoint.get("activity_details"))
          : null;

        const digest = buildRunDigest(
          {
            id: source.id,
            startedAt: source.startedAt,
            sportType: source.sportType,
            durationMinutes: source.durationMinutes,
            distanceMeters: source.distanceMeters,
            avgPaceSecPerKm: source.avgPaceSecPerKm,
            avgHr: source.avgHr,
            maxHr: source.maxHr,
            avgCadence: source.avgCadence,
            maxCadence: source.maxCadence,
            avgRespirationRate: source.avgRespirationRate,
            elevationGain: source.elevationGain,
            avgGroundContactTime: source.avgGroundContactTime,
            gctBalance: source.gctBalance,
            verticalOscillation: source.verticalOscillation,
            verticalRatio: source.verticalRatio,
            strideLength: source.strideLength,
            laps: source.laps,
            profile: { heightCm: profile?.heightCm ?? null },
          },
          {
            includePerMinute: wantsPerMinute,
            perMinuteHr: perMinute ?? undefined,
            perMinutePace: perMinute ?? undefined,
          },
        );
        // The Laufanalyse of the activity page, from the recorded stream.
        const stream = parseStream(rawByEndpoint.get("activity_details"));
        const analysis = stream ? analyzeRun(runSamples(stream)) : null;
        const analysisLines: string[] = [];
        if (analysis) {
          const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
          analysisLines.push(
            "",
            "Stream analysis (pauses removed, as on the activity page):",
            `- Moving time ${fmtClock(analysis.movingSeconds)} over ${km(analysis.distanceM)}km, pace ${fmtPace(analysis.paceSecPerKm)}/km${
              analysis.gapSecPerKm != null
                ? `, grade-adjusted pace ${fmtPace(analysis.gapSecPerKm)}/km`
                : ""
            }${analysis.elevGainM != null ? `, ${Math.round(analysis.elevGainM)}m climbed` : ""}`,
          );
          if (analysis.splitPct != null) {
            analysisLines.push(
              `- Second half vs first half (pace): ${pct(analysis.splitPct)} (negative = second half faster)`,
            );
          }
          if (analysis.paceVariabilityPct != null) {
            analysisLines.push(
              `- Pace variability across the kilometres: ${analysis.paceVariabilityPct.toFixed(1)}%`,
            );
          }
          analysisLines.push(
            analysis.decouplingPct != null
              ? `- Pa:Hr decoupling: ${pct(analysis.decouplingPct)} (positive = pace per heartbeat fell in the second half)${
                  analysis.hrDriftBpm != null
                    ? `, heart-rate drift ${analysis.hrDriftBpm > 0 ? "+" : ""}${Math.round(analysis.hrDriftBpm)} bpm`
                    : ""
                }`
              : "- Pa:Hr decoupling: not computed (needs 20 minutes of movement with heart rate)",
          );
          if (analysis.bestEfforts.length > 0) {
            analysisLines.push(
              `- Fastest stretches inside this run (on the clock — standing time inside a stretch counts): ${analysis.bestEfforts
                .map(
                  (e) => `${distanceLabel(e.distanceM)} ${fmtClock(e.seconds)}`,
                )
                .join(", ")}`,
            );
          }
        }
        sections.push(
          `\n## Concrete Run Details${
            target.type !== "latest"
              ? ` (targeted: ${target.day})`
              : " (most recent)"
          }\n${digest}${analysisLines.join("\n")}`,
        );
      }
    }
  }

  // 4. Zone Distribution (30 days) ----------------------------------------
  {
    let totalZ1 = 0,
      totalZ2 = 0,
      totalZ3 = 0,
      totalZ4 = 0,
      totalZ5 = 0;
    let hasZoneData = false;
    for (const a of humanizedMetrics30) {
      const zones = a.hrZoneMinutes as
        | {
            zone1: number;
            zone2: number;
            zone3: number;
            zone4: number;
            zone5: number;
          }
        | null
        | undefined;
      if (zones) {
        hasZoneData = true;
        totalZ1 += zones.zone1;
        totalZ2 += zones.zone2;
        totalZ3 += zones.zone3;
        totalZ4 += zones.zone4;
        totalZ5 += zones.zone5;
      }
    }
    if (hasZoneData) {
      const total = totalZ1 + totalZ2 + totalZ3 + totalZ4 + totalZ5 || 1;
      const pct = (v: number) => ((v / total) * 100).toFixed(1);
      const lines: string[] = ["## Zone Distribution (Last 30 Days)"];
      lines.push(`- Zone 1 (Recovery): ${pct(totalZ1)}%`);
      lines.push(`- Zone 2 (Aerobic): ${pct(totalZ2)}%`);
      lines.push(`- Zone 3 (Tempo): ${pct(totalZ3)}%`);
      lines.push(`- Zone 4 (Threshold): ${pct(totalZ4)}%`);
      lines.push(`- Zone 5 (VO2max): ${pct(totalZ5)}%`);
      sections.push(lines.join("\n"));
    }
  }

  // 5. Sleep (last 7 days) -------------------------------------------------
  {
    const sleepDays = metrics14
      .slice(0, 7)
      .filter((m) => m.totalSleepMinutes != null);
    if (sleepDays.length > 0) {
      const lines: string[] = ["## Sleep (Last 7 Days)"];
      for (const d of sleepDays) {
        const score = d.sleepScore != null ? `score ${d.sleepScore}` : "";
        const hrv = d.hrv != null ? `HRV ${Math.round(d.hrv)}` : "";
        lines.push(
          `- ${d.date}: ${fmtMin(d.totalSleepMinutes)}${score ? `, ${score}` : ""}${hrv ? `, ${hrv}` : ""}`,
        );
      }
      // Sleep debt
      const latestDebt = sleepDays.find((d) => d.sleepDebtMinutes != null);
      if (
        latestDebt?.sleepDebtMinutes != null &&
        latestDebt.sleepDebtMinutes > 0
      ) {
        lines.push(
          `- Current sleep debt: ${fmtMin(latestDebt.sleepDebtMinutes)}`,
        );
      }
      sections.push(lines.join("\n"));
    }
  }

  // 6. Readiness & Recovery ------------------------------------------------
  {
    const today = metrics14[0];
    const lines: string[] = ["## Readiness & Recovery"];
    if (latestReadiness) {
      lines.push(
        `- Readiness Score: ${latestReadiness.score}/100 (${latestReadiness.zone})`,
      );
    }
    if (today) {
      if (today.bodyBatteryEnd != null) {
        const range =
          today.bodyBatteryHigh != null && today.bodyBatteryLow != null
            ? ` (today's range ${today.bodyBatteryLow}-${today.bodyBatteryHigh}%)`
            : "";
        lines.push(`- Body Battery: ${today.bodyBatteryEnd}% now${range}`);
      }
      if (today.stressScore != null)
        lines.push(`- Stress: ${today.stressScore}`);
      if (today.hrv != null)
        lines.push(`- Today's HRV: ${Math.round(today.hrv)} ms`);
      if (today.restingHr != null)
        lines.push(`- Resting HR: ${today.restingHr} bpm`);
      if (today.spo2 != null)
        lines.push(
          `- SpO2 (blood oxygen): ${Math.round(today.spo2)}% (normal: 95-100%)`,
        );
      if (today.respirationRate != null)
        lines.push(
          `- Respiration Rate: ${today.respirationRate.toFixed(1)} breaths/min (normal: 12-20)`,
        );
    }
    if (lines.length > 1) sections.push(lines.join("\n"));
  }

  // 6a. Last night against the personal normal range — the table on Heute ---
  if (findings?.date && findings.findings.length > 0) {
    const lines: string[] = [
      `## Last Night vs. Personal Normal Range (table "Messwerte der Nacht" on Heute, row of ${findings.date})`,
      '- Normal range = mean ± 1 standard deviation of the athlete\'s own previous 28 days. "notable" = outside it on the unfavourable side, "strong" = more than 2 standard deviations from the mean. Outside on the favourable side is not flagged.',
    ];
    for (const f of findings.findings) {
      const unit = f.unit ? ` ${f.unit}` : "";
      lines.push(
        f.range
          ? `- ${f.label}: ${f.value.toFixed(f.digits)}${unit} — normal ${f.range.low.toFixed(f.digits)}-${f.range.high.toFixed(f.digits)}${unit} (${f.range.days} days) → ${f.status}${f.deviation === "none" ? "" : `, ${f.deviation}`}`
          : `- ${f.label}: ${f.value.toFixed(f.digits)}${unit} — no normal range yet (needs 7 days of history)`,
      );
    }
    lines.push(
      `- Flagged: ${findings.outside} of ${findings.findings.length} measurements.`,
    );
    if (findings.usualReadiness) {
      lines.push(
        `- The readiness score itself usually sits between ${Math.round(findings.usualReadiness.low)} and ${Math.round(findings.usualReadiness.high)} (same 28 days).`,
      );
    }
    sections.push(lines.join("\n"));
  }

  // 6a2. Habitual values against a published reference group — the
  // "Vergleich mit der Bevölkerung" cards on Vitalwerte, HRV and Schlaf ---
  if (population) {
    const rows = [
      {
        label: "Resting HR",
        unit: "bpm",
        digits: 0,
        result: population.restingHr,
        group:
          "Fenland Study, 10,865 adults aged 29-65 from English GP lists, by sex but not by age; ECG daily minimum, the same construct as the watch's resting HR",
      },
      {
        label: "Overnight HRV",
        unit: "ms",
        digits: 0,
        result: population.hrv,
        group:
          "21,604 WHOOP users of the athlete's age and sex — fitter than the general population, so the true population rank is likely higher",
      },
      {
        label: "Sleep duration",
        unit: "h",
        digits: 1,
        result: population.sleep,
        group:
          "116,879 users of an under-mattress sleep sensor, all adults together; coarse, good to about ten points",
      },
    ];
    const lines = rows.flatMap(({ label, unit, digits, result, group }) => {
      if (!result) return [];
      // The source prints nothing beyond its outer percentiles.
      const rank =
        result.percentile <= result.bounds[0]
          ? `at or below percentile ${result.bounds[0]}`
          : result.percentile >= result.bounds[1]
            ? `at or above percentile ${result.bounds[1]}`
            : `percentile ${result.percentile}`;
      return [
        `- ${label}: ${population.windowDays}-day mean ${result.value.toFixed(digits)} ${unit} (${result.days} days) → ${rank}; reference median ${result.reference.median.toFixed(digits)}, middle half ${result.reference.p25.toFixed(digits)}-${result.reference.p75.toFixed(digits)} ${unit}. Group: ${group}.`,
      ];
    });
    if (lines.length > 0) {
      sections.push(
        [
          '## Population Reference (cards "Vergleich mit der Bevölkerung" on Vitalwerte, HRV and Schlaf)',
          "- Percentile = share of the reference group with a LOWER value. It is a position, not a verdict.",
          ...lines,
        ].join("\n"),
      );
    }
  }

  // 6b. SpO2 Trends (last 7 days) -----------------------------------------
  {
    const spo2Days = metrics14.slice(0, 7).filter((m) => m.spo2 != null);
    if (spo2Days.length > 0) {
      const lines: string[] = ["## Blood Oxygen (SpO2) — Last 7 Days"];
      for (const d of spo2Days) {
        const spo2Rounded = Math.round(d.spo2!);
        const status =
          spo2Rounded < 90
            ? "⚠️ LOW"
            : spo2Rounded < 95
              ? "borderline"
              : "normal";
        lines.push(`- ${d.date}: ${spo2Rounded}% (${status})`);
      }
      const avg = spo2Days.reduce((s, d) => s + d.spo2!, 0) / spo2Days.length;
      lines.push(`- 7-day average: ${avg.toFixed(1)}%`);
      sections.push(lines.join("\n"));
    }
  }

  // 7. Journal (last 7 days) -----------------------------------------------
  if (journal7.length > 0) {
    const lines: string[] = ["## Journal (Last 7 Days)"];
    for (const j of journal7) {
      const parts: string[] = [];
      if (j.sorenessScore != null) {
        const regions =
          Array.isArray(j.sorenessRegions) && j.sorenessRegions.length > 0
            ? ` (${j.sorenessRegions.slice(0, 3).join(", ")})`
            : "";
        parts.push(`soreness=${j.sorenessScore}${regions}`);
      }
      if (j.moodScore != null) parts.push(`mood=${j.moodScore}`);
      if (j.alcoholDrinks != null && j.alcoholDrinks > 0)
        parts.push(`alcohol=${j.alcoholDrinks}`);
      if (j.caffeineAmountMg != null && j.caffeineAmountMg > 0)
        parts.push(`caffeine=${j.caffeineAmountMg}mg`);
      // Top tags from JSONB
      if (j.tags && typeof j.tags === "object") {
        const tagEntries = Object.entries(
          j.tags as Record<string, unknown>,
        ).slice(0, 3);
        for (const [k, v] of tagEntries) parts.push(`${k}=${String(v)}`);
      }
      const tagStr = parts.length > 0 ? parts.join(", ") : "";
      const notesStr = j.notes ? `, notes: "${j.notes.slice(0, 80)}"` : "";
      lines.push(`- ${j.date}: ${tagStr}${notesStr}`);
    }
    sections.push(lines.join("\n"));
  }

  // 8. Interventions (recent) ----------------------------------------------
  if (interventions10.length > 0) {
    const cutoff = localIsoDay(30);
    const recent = interventions10.filter((i) => i.date >= cutoff);
    if (recent.length > 0) {
      const lines: string[] = ["## Recent Interventions (Last 30 Days)"];
      for (const i of recent) {
        const eff =
          i.effectivenessRating != null
            ? ` — effectiveness: ${i.effectivenessRating}/5`
            : "";
        const outcome = i.outcomeNotes
          ? ` — outcome: ${i.outcomeNotes.slice(0, 60)}`
          : "";
        const desc = i.description ? ` — ${i.description.slice(0, 60)}` : "";
        lines.push(`- ${i.date}: [${i.type}]${desc}${eff}${outcome}`);
      }
      sections.push(lines.join("\n"));
    }
  }

  // 9. Advanced Load Metrics -----------------------------------------------
  const latestAdv = advancedMetrics42[0];
  if (latestAdv) {
    const lines: string[] = ["## Advanced Load Metrics (Latest)"];
    if (latestAdv.ctl != null && latestAdv.atl != null && latestAdv.tsb != null)
      lines.push(
        `- CTL (Fitness): ${latestAdv.ctl.toFixed(1)} | ATL (Fatigue): ${latestAdv.atl.toFixed(1)} | TSB (Form): ${latestAdv.tsb.toFixed(1)}`,
      );
    if (latestAdv.acwr != null)
      lines.push(
        `- ACWR: ${latestAdv.acwr.toFixed(2)} (${describeAcwr(latestAdv.acwr, null)})`,
      );
    if (latestAdv.rampRate != null)
      lines.push(
        `- Ramp Rate: ${latestAdv.rampRate > 0 ? "+" : ""}${latestAdv.rampRate.toFixed(1)}%`,
      );
    if (latestAdv.cp != null) lines.push(`- CP: ${Math.round(latestAdv.cp)}w`);
    if (latestAdv.wPrime != null)
      lines.push(`- W': ${Math.round(latestAdv.wPrime)}J`);
    if (latestAdv.mftp != null)
      lines.push(`- mFTP: ${Math.round(latestAdv.mftp)}w`);
    if (latestAdv.effectiveVo2max != null)
      lines.push(`- Effective VO2max: ${latestAdv.effectiveVo2max.toFixed(1)}`);
    if (lines.length > 1) sections.push(lines.join("\n"));
  }

  // 10. Personal Baselines -------------------------------------------------
  if (baselines.length > 0) {
    const lines: string[] = ["## Personal Baselines (90-day)"];
    const today = metrics14[0];
    for (const b of baselines) {
      const sd =
        b.baselineSD != null ? ` (SD: ${b.baselineSD.toFixed(1)})` : "";
      let todayStr = "";
      if (b.zScoreLatest != null) {
        const z = b.zScoreLatest;
        const zLabel =
          z < -1.5
            ? "well below baseline"
            : z < -0.5
              ? "below baseline"
              : z > 1.5
                ? "well above baseline"
                : z > 0.5
                  ? "above baseline"
                  : "within normal range";
        todayStr = ` — today's z-score: ${z.toFixed(1)} (${zLabel})`;
      }
      if (b.metricName === "hrv") {
        const val =
          today?.hrv != null ? `, today: ${Math.round(today.hrv)} ms` : "";
        lines.push(
          `- HRV baseline: ${b.baselineValue.toFixed(1)} ms${sd}${todayStr}${val}`,
        );
      } else if (b.metricName === "restingHr") {
        const val =
          today?.restingHr != null ? `, today: ${today.restingHr} bpm` : "";
        lines.push(
          `- Resting HR baseline: ${Math.round(b.baselineValue)} bpm${sd}${todayStr}${val}`,
        );
      } else if (b.metricName === "sleep") {
        lines.push(
          `- Sleep baseline: ${fmtMin(b.baselineValue)}${sd}${todayStr}`,
        );
      }
    }
    if (lines.length > 1) sections.push(lines.join("\n"));
  }

  // 11. Metric Trends (Direction & Rate of Change) --------------------------
  {
    const lines: string[] = ["## Metric Trends (Direction & Rate of Change)"];

    const trendEmoji = (pctChange: number): string => {
      if (pctChange > 2) return "↑";
      if (pctChange < -2) return "↓";
      return "→";
    };

    const fmtPct = (v: number): string =>
      `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

    // Helper: find a metric value N days ago from a sorted (desc) array
    const findValueNDaysAgo = <T extends { date: string }>(
      arr: T[],
      daysAgo: number,
      getter: (item: T) => number | null | undefined,
    ): number | null => {
      const target = localIsoDay(daysAgo);
      // Find closest entry on or before the target date
      for (const item of arr) {
        if (item.date <= target) {
          const v = getter(item);
          return v != null ? v : null;
        }
      }
      return null;
    };

    const latestAdvMetric = advancedMetrics42[0];

    // CTL trend
    if (latestAdvMetric?.ctl != null) {
      const ctl7 = findValueNDaysAgo(advancedMetrics42, 7, (m) => m.ctl);
      const ctl30 = findValueNDaysAgo(advancedMetrics42, 30, (m) => m.ctl);
      const now = latestAdvMetric.ctl;
      if (ctl7 != null) {
        const pct = ctl7 !== 0 ? ((now - ctl7) / Math.abs(ctl7)) * 100 : 0;
        const label =
          pct > 2
            ? "improving fitness"
            : pct < -2
              ? "declining fitness"
              : "stable fitness";
        lines.push(
          `- CTL: ${ctl7.toFixed(1)} → ${now.toFixed(1)} over 7 days (${trendEmoji(pct)} ${fmtPct(pct)}, ${label})`,
        );
      }
      if (ctl30 != null) {
        const pct = ctl30 !== 0 ? ((now - ctl30) / Math.abs(ctl30)) * 100 : 0;
        lines.push(
          `- CTL 30-day: ${ctl30.toFixed(1)} → ${now.toFixed(1)} (${trendEmoji(pct)} ${fmtPct(pct)})`,
        );
      }
    }

    // ATL trend
    if (latestAdvMetric?.atl != null) {
      const atl7 = findValueNDaysAgo(advancedMetrics42, 7, (m) => m.atl);
      const now = latestAdvMetric.atl;
      if (atl7 != null) {
        const pct = atl7 !== 0 ? ((now - atl7) / Math.abs(atl7)) * 100 : 0;
        const label =
          pct > 2
            ? "increasing fatigue"
            : pct < -2
              ? "decreasing fatigue"
              : "stable fatigue";
        lines.push(
          `- ATL: ${atl7.toFixed(1)} → ${now.toFixed(1)} over 7 days (${trendEmoji(pct)} ${fmtPct(pct)}, ${label})`,
        );
      }
    }

    // TSB trend
    if (latestAdvMetric?.tsb != null) {
      const tsb7 = findValueNDaysAgo(advancedMetrics42, 7, (m) => m.tsb);
      const now = latestAdvMetric.tsb;
      if (tsb7 != null) {
        const pct = tsb7 !== 0 ? ((now - tsb7) / Math.abs(tsb7)) * 100 : 0;
        const label =
          now < -20
            ? "overreaching risk"
            : pct < -2
              ? "declining form — may need deload"
              : pct > 2
                ? "improving form"
                : "stable form";
        lines.push(
          `- TSB: ${tsb7.toFixed(1)} → ${now.toFixed(1)} over 7 days (${trendEmoji(pct)} ${label})`,
        );
      }
    }

    // ACWR trend
    if (latestAdvMetric?.acwr != null) {
      const acwr7 = findValueNDaysAgo(advancedMetrics42, 7, (m) => m.acwr);
      const now = latestAdvMetric.acwr;
      if (acwr7 != null) {
        const pct = acwr7 !== 0 ? ((now - acwr7) / Math.abs(acwr7)) * 100 : 0;
        const rangeLabel =
          now >= 0.8 && now <= 1.3
            ? "within safe range"
            : now > 1.3
              ? "elevated — injury risk"
              : "under-training zone";
        lines.push(
          `- ACWR: ${acwr7.toFixed(2)} → ${now.toFixed(2)} over 7 days (${trendEmoji(pct)} ${rangeLabel})`,
        );
      }
    }

    // Resting HR trend (from metrics14)
    const todayMetric = metrics14[0];
    const day7Metric = metrics14.find((m) => m.date <= localIsoDay(7));
    if (todayMetric?.restingHr != null && day7Metric?.restingHr != null) {
      const now = todayMetric.restingHr;
      const prev = day7Metric.restingHr;
      const pct = prev !== 0 ? ((now - prev) / Math.abs(prev)) * 100 : 0;
      const hrBaseline = baselines.find((b) => b.metricName === "restingHr");
      let zContext = "";
      if (hrBaseline?.zScoreLatest != null) {
        const z = hrBaseline.zScoreLatest;
        zContext =
          z > 1.0 ? " — above baseline" : z < -1.0 ? " — below baseline" : "";
      }
      lines.push(
        `- Resting HR: ${prev} → ${now} bpm over 7 days (${trendEmoji(pct)} ${fmtPct(pct)}${zContext})`,
      );
    }

    // HRV trend (from metrics14)
    if (todayMetric?.hrv != null && day7Metric?.hrv != null) {
      const now = todayMetric.hrv;
      const prev = day7Metric.hrv;
      const pct = prev !== 0 ? ((now - prev) / Math.abs(prev)) * 100 : 0;
      const hrvBaseline = baselines.find((b) => b.metricName === "hrv");
      let zContext = "";
      if (hrvBaseline?.zScoreLatest != null) {
        const z = hrvBaseline.zScoreLatest;
        zContext =
          z < -1.5 ? " — recovery concern" : z < -0.5 ? " — monitor" : "";
      }
      lines.push(
        `- HRV: ${Math.round(prev)} → ${Math.round(now)} ms over 7 days (${trendEmoji(pct)} ${fmtPct(pct)}${zContext})`,
      );
    }

    // Sleep score trend (7-day avg vs prior 7-day avg from metrics14)
    {
      const recent7 = metrics14.slice(0, 7).filter((m) => m.sleepScore != null);
      const prior7 = metrics14.slice(7, 14).filter((m) => m.sleepScore != null);
      if (recent7.length >= 3 && prior7.length >= 3) {
        const recentAvg =
          recent7.reduce((s, m) => s + (m.sleepScore ?? 0), 0) / recent7.length;
        const priorAvg =
          prior7.reduce((s, m) => s + (m.sleepScore ?? 0), 0) / prior7.length;
        const pct =
          priorAvg !== 0
            ? ((recentAvg - priorAvg) / Math.abs(priorAvg)) * 100
            : 0;
        const label =
          pct < -2
            ? "declining — prioritize sleep"
            : pct > 2
              ? "improving"
              : "stable";
        lines.push(
          `- Sleep Score: ${Math.round(priorAvg)} → ${Math.round(recentAvg)} avg over 7 days (${trendEmoji(pct)} ${label})`,
        );
      }
    }

    // VO2max trend (30-day)
    if (latestVo2) {
      const vo2_30 = findValueNDaysAgo(
        advancedMetrics42,
        30,
        (m) => m.effectiveVo2max,
      );
      if (vo2_30 != null) {
        const now = latestVo2.value;
        const pct =
          vo2_30 !== 0 ? ((now - vo2_30) / Math.abs(vo2_30)) * 100 : 0;
        const label =
          Math.abs(pct) <= 2
            ? "stable, no significant change in 30 days"
            : pct > 0
              ? "improving"
              : "declining";
        lines.push(
          `- VO2max: ${vo2_30.toFixed(1)} → ${now.toFixed(1)} over 30 days (${trendEmoji(pct)} ${label})`,
        );
      } else {
        lines.push(
          `- VO2max: ${latestVo2.value.toFixed(1)} (insufficient history for trend)`,
        );
      }
    }

    if (lines.length > 1) sections.push(lines.join("\n"));
  }

  // 12. Chart Interpretation Guide ------------------------------------------
  {
    const lines: string[] = ["## Chart Interpretation Guide"];
    const latestAdvMetric = advancedMetrics42[0];

    // PMC Chart interpretation
    if (
      latestAdvMetric?.ctl != null &&
      latestAdvMetric.atl != null &&
      latestAdvMetric.tsb != null
    ) {
      const ctl7 = advancedMetrics42.find((m) => m.date <= localIsoDay(7));
      let rampNote = "";
      if (ctl7?.ctl != null && latestAdvMetric.rampRate != null) {
        rampNote =
          Math.abs(latestAdvMetric.rampRate) > 8
            ? ` Ramp rate ${latestAdvMetric.rampRate.toFixed(1)}% exceeds safe limit (5-8%). Reduce volume.`
            : ` Ramp rate ${latestAdvMetric.rampRate.toFixed(1)}%/week (safe <5-8 pts).`;
      }
      const tsbNote =
        latestAdvMetric.tsb < -20
          ? ` TSB at ${latestAdvMetric.tsb.toFixed(1)} suggests overreaching — consider a 5-7 day deload.`
          : latestAdvMetric.tsb < -10
            ? ` TSB at ${latestAdvMetric.tsb.toFixed(1)} suggests moderate fatigue. Consider a 3-5 day taper if racing soon.`
            : latestAdvMetric.tsb > 5
              ? ` TSB at ${latestAdvMetric.tsb.toFixed(1)} — well rested, ready for quality sessions or racing.`
              : ` TSB at ${latestAdvMetric.tsb.toFixed(1)} — balanced training/recovery.`;
      lines.push(
        `- **PMC Chart (Training)**: CTL ${latestAdvMetric.ctl.toFixed(1)}, ATL ${latestAdvMetric.atl.toFixed(1)}.${rampNote}${tsbNote}`,
      );
    }

    // Zone Distribution interpretation
    {
      let totalZ1 = 0,
        totalZ2 = 0,
        totalZ3 = 0,
        totalZ4 = 0,
        totalZ5 = 0;
      let hasZoneData = false;
      for (const a of metrics30) {
        const zones = a.hrZoneMinutes as
          | {
              zone1: number;
              zone2: number;
              zone3: number;
              zone4: number;
              zone5: number;
            }
          | null
          | undefined;
        if (zones) {
          hasZoneData = true;
          totalZ1 += zones.zone1;
          totalZ2 += zones.zone2;
          totalZ3 += zones.zone3;
          totalZ4 += zones.zone4;
          totalZ5 += zones.zone5;
        }
      }
      if (hasZoneData) {
        const total = totalZ1 + totalZ2 + totalZ3 + totalZ4 + totalZ5 || 1;
        const pctZ12 = ((totalZ1 + totalZ2) / total) * 100;
        const pctZ3 = (totalZ3 / total) * 100;
        const pct = (v: number) => ((v / total) * 100).toFixed(0);
        let advice: string;
        if (pctZ3 > 25) {
          advice = ` Too much Zone 3 (no man's land) at ${pctZ3.toFixed(0)}%. Target: 75-80% Zone 1-2, 15-20% Zone 4-5, <5% Zone 3.`;
        } else if (pctZ12 < 70) {
          advice = ` Low-intensity volume at ${pctZ12.toFixed(0)}% is below the 75-80% polarized target. Add more easy sessions.`;
        } else {
          advice = ` Distribution looks reasonable for polarized training.`;
        }
        lines.push(
          `- **Zone Distribution (Zones)**: Current split ${pct(totalZ1)}/${pct(totalZ2)}/${pct(totalZ3)}/${pct(totalZ4)}/${pct(totalZ5)}% (Z1-Z5).${advice}`,
        );
      }
    }

    // Sleep interpretation
    {
      const sleepDays = metrics14
        .slice(0, 7)
        .filter((m) => m.totalSleepMinutes != null);
      if (sleepDays.length > 0) {
        const avgMinutes =
          sleepDays.reduce((s, m) => s + (m.totalSleepMinutes ?? 0), 0) /
          sleepDays.length;
        const avgHours = avgMinutes / 60;
        const advice =
          avgHours < 7
            ? ` Below 7h threshold. 1-month target: 7+ hours avg.`
            : avgHours < 8
              ? ` Adequate but could benefit from targeting 8h for performance gains (Mah et al.).`
              : ` Excellent sleep duration supporting recovery.`;
        lines.push(
          `- **Sleep (Sleep)**: Average ${avgHours.toFixed(1)}h this week.${advice}`,
        );
      }
    }

    // Readiness interpretation
    if (latestReadiness) {
      const score = latestReadiness.score;
      const advice =
        score < 40
          ? ` Below 40 threshold — deload recommended. Reduce training intensity and volume.`
          : score < 60
            ? ` Moderate readiness. Avoid high-intensity work; prioritize easy sessions and recovery.`
            : score < 80
              ? ` Good readiness. Proceed with planned training, monitor how you feel.`
              : ` Excellent readiness. Ideal day for quality/hard sessions.`;
      lines.push(
        `- **Readiness (Heute)**: Score ${score}/100 — ${latestReadiness.zone}.${advice}`,
      );
    }

    // ACWR interpretation
    if (latestAdvMetric?.acwr != null) {
      const acwr = latestAdvMetric.acwr;
      // Descriptive only. No risk band, no prescription derived from the
      // ratio alone — see describeAcwr() for why.
      lines.push(
        `- **ACWR (Training)**: ${acwr.toFixed(2)} — ${describeAcwr(acwr, null)}. Read alongside the absolute chronic load; the ratio on its own does not indicate injury risk.`,
      );
    }

    // Resting HR autonomic stress check
    {
      const hrBaseline = baselines.find((b) => b.metricName === "restingHr");
      if (hrBaseline?.zScoreLatest != null && hrBaseline.zScoreLatest < -1.5) {
        lines.push(
          `- **Autonomic Stress Alert**: Resting HR z-score ${hrBaseline.zScoreLatest.toFixed(1)} indicates significant autonomic stress. Prioritize recovery and consider skipping high-intensity sessions.`,
        );
      }
    }

    if (lines.length > 1) sections.push(lines.join("\n"));
  }

  const result = sections.join("\n\n");

  // Cap the context as a safety floor. A hosted model has orders of
  // magnitude more room, so the cap is only a guard, not a hard budget.
  // Sections are ordered most-important-first, so truncation still degrades
  // gracefully rather than losing the grounding rules.
  const cap = 40_000;
  if (result.length > cap) {
    return result.slice(0, cap) + "\n\n[... context trimmed for performance]";
  }

  return result;
}
