import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import type { db as Database } from "@acme/db/client";
import type { PopulationMetric } from "@acme/engine";
import { and, asc, desc, eq, gte, lte } from "@acme/db";
import { Activity, DailyMetric, Profile } from "@acme/db/schema";
import { comparePopulation, computeEnergyBank } from "@acme/engine";

import { localIsoDay, resolveTimezone } from "../lib/timezone";
import { protectedProcedure } from "../trpc";

type DailyMetricRow = typeof DailyMetric.$inferSelect;
export interface TrendPoint {
  date: string;
  value: number;
}
type MetricStatus =
  | "normal"
  | "low"
  | "critical"
  | "elevated"
  | "high"
  | "depleted"
  | "no_data";

/** Compute a rolling average over `window` days. */
function computeRolling(data: TrendPoint[], window: number) {
  return data.map((d, i) => {
    const start = Math.max(0, i - window + 1);
    const slice = data.slice(start, i + 1);
    const avg = slice.reduce((s, x) => s + x.value, 0) / slice.length;
    return { date: d.date, value: Math.round(avg * 10) / 10 };
  });
}

/** Compute baseline deviation as a percentage. */
function deviationPct(current: number, baseline: number): number | null {
  if (baseline == null || baseline === 0) return null;
  return Math.round(((current - baseline) / baseline) * 1000) / 10;
}

/** Compute absolute deviation (for skin temperature). */
function deviationAbs(current: number, baseline: number): number | null {
  if (baseline == null) return null;
  return Math.round((current - baseline) * 10) / 10;
}

function latestValue(data: TrendPoint[]): number | null {
  return data.length > 0 ? data[data.length - 1]!.value : null;
}

function buildTrend(
  metrics: DailyMetricRow[],
  displaySince: string,
  getValue: (metric: DailyMetricRow) => number | null | undefined,
) {
  const allData = metrics
    .map((m) => ({ date: m.date, value: getValue(m) }))
    .filter((m): m is TrendPoint => m.value !== null && m.value !== undefined);
  const displayData = allData.filter((m) => m.date >= displaySince);
  const baselineWindow = allData.slice(-30);
  const baselineDays = baselineWindow.length;
  const baseline =
    baselineDays >= 30
      ? Math.round(
          (baselineWindow.reduce((sum, m) => sum + m.value, 0) / baselineDays) *
            10,
        ) / 10
      : null;

  return {
    daily: displayData,
    rolling7d: computeRolling(displayData, 7),
    baseline,
    latest: latestValue(displayData),
    daysWithData: displayData.length,
    baselineDays,
  };
}

function assessLowerIsBetter(
  latest: number | null,
  baseline: number | null,
): "normal" | "elevated" | "high" | "no_data" {
  if (latest === null || baseline === null) return "no_data";
  const deviation = deviationPct(latest, baseline);
  if (deviation === null) return "no_data";
  if (deviation <= 3) return "normal";
  if (deviation <= 7) return "elevated";
  return "high";
}

function assessHigherIsBetter(
  latest: number | null,
  baseline: number | null,
): "normal" | "low" | "critical" | "no_data" {
  if (latest === null || baseline === null) return "no_data";
  const deviation = deviationPct(latest, baseline);
  if (deviation === null) return "no_data";
  if (deviation >= -3) return "normal";
  if (deviation >= -7) return "low";
  return "critical";
}

/** The stretch a habitual value is averaged over, and the least it needs. */
const POPULATION_DAYS = 30;
const POPULATION_MIN_DAYS = 14;

/**
 * Resting heart rate, overnight HRV and sleep duration as percentiles of a
 * published reference group — the comparison cards on Vitalwerte, HRV and
 * Schlaf, and what the coach is told so all of them quote the same figure.
 *
 * Every reference describes a person's habitual value, not a single night,
 * so each metric is the mean of the last 30 days and is left out below 14
 * days of data. Sleep is compared in hours, the unit of its table.
 */
export async function loadPopulationReference(
  db: typeof Database,
  userId: string,
) {
  const [rows, profile] = await Promise.all([
    db.query.DailyMetric.findMany({
      where: and(
        eq(DailyMetric.userId, userId),
        gte(DailyMetric.date, localIsoDay(POPULATION_DAYS)),
      ),
      columns: { restingHr: true, hrv: true, totalSleepMinutes: true },
    }),
    db.query.Profile.findFirst({
      where: eq(Profile.userId, userId),
      columns: { age: true, sex: true },
    }),
  ]);

  const compare = (
    metric: PopulationMetric,
    getValue: (row: (typeof rows)[number]) => number | null,
  ) => {
    const values = rows
      .map(getValue)
      .filter((v): v is number => v != null && v > 0);
    if (values.length < POPULATION_MIN_DAYS) return null;
    const value =
      Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
    const comparison = comparePopulation(metric, {
      value,
      age: profile?.age,
      sex: profile?.sex,
    });
    return comparison && { value, days: values.length, ...comparison };
  };

  return {
    windowDays: POPULATION_DAYS,
    restingHr: compare("restingHr", (m) => m.restingHr),
    hrv: compare("hrv", (m) => m.hrv),
    sleep: compare(
      "sleep",
      (m) => m.totalSleepMinutes && m.totalSleepMinutes / 60,
    ),
  };
}

export const vitalsRouter = {
  getPopulationReference: protectedProcedure.query(({ ctx }) =>
    loadPopulationReference(ctx.db, ctx.session.user.id),
  ),

  /** Recovery vitals from daily Garmin metrics with 30-day baselines. */
  getTrends: protectedProcedure
    .input(z.object({ days: z.number().min(7).max(365).default(30) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const displaySince = localIsoDay(input.days);
      const since = localIsoDay(Math.max(input.days, 30));

      const metrics = await ctx.db.query.DailyMetric.findMany({
        where: and(
          eq(DailyMetric.userId, userId),
          gte(DailyMetric.date, since),
        ),
        orderBy: asc(DailyMetric.date),
      });

      const spo2 = buildTrend(metrics, displaySince, (m) => m.spo2);
      const respirationRate = buildTrend(
        metrics,
        displaySince,
        (m) => m.respirationRate,
      );
      const skinTemp = buildTrend(metrics, displaySince, (m) => m.skinTemp);
      const restingHr = buildTrend(metrics, displaySince, (m) => m.restingHr);
      const bodyBattery = buildTrend(
        metrics,
        displaySince,
        (m) => m.bodyBatteryHigh ?? m.bodyBatteryEnd,
      );
      const stress = buildTrend(metrics, displaySince, (m) => m.stressScore);

      const spo2Status: "normal" | "low" | "critical" | "no_data" =
        spo2.latest === null
          ? "no_data"
          : spo2.latest >= 95
            ? "normal"
            : spo2.latest >= 90
              ? "low"
              : "critical";

      const skinTempStatus: "normal" | "elevated" | "high" | "no_data" =
        skinTemp.latest === null || skinTemp.baseline === null
          ? "no_data"
          : Math.abs(skinTemp.latest - skinTemp.baseline) <= 0.3
            ? "normal"
            : Math.abs(skinTemp.latest - skinTemp.baseline) <= 0.8
              ? "elevated"
              : "high";

      const bodyBatteryAssessment =
        bodyBattery.latest === null || bodyBattery.baseline === null
          ? null
          : assessHigherIsBetter(bodyBattery.latest, bodyBattery.baseline);
      const bodyBatteryStatus: MetricStatus =
        bodyBatteryAssessment === null
          ? "no_data"
          : bodyBatteryAssessment === "critical"
            ? "depleted"
            : bodyBatteryAssessment;

      return {
        spo2: {
          ...spo2,
          status: spo2Status,
          deviation:
            spo2.latest != null && spo2.baseline != null
              ? deviationPct(spo2.latest, spo2.baseline)
              : null,
        },
        respirationRate: {
          ...respirationRate,
          status: assessLowerIsBetter(
            respirationRate.latest,
            respirationRate.baseline,
          ),
          deviation:
            respirationRate.latest != null && respirationRate.baseline != null
              ? deviationPct(respirationRate.latest, respirationRate.baseline)
              : null,
        },
        skinTemp: {
          ...skinTemp,
          status: skinTempStatus,
          deviation:
            skinTemp.latest != null && skinTemp.baseline != null
              ? deviationAbs(skinTemp.latest, skinTemp.baseline)
              : null,
        },
        restingHr: {
          ...restingHr,
          status: assessLowerIsBetter(restingHr.latest, restingHr.baseline),
          deviation:
            restingHr.latest != null && restingHr.baseline != null
              ? deviationPct(restingHr.latest, restingHr.baseline)
              : null,
        },
        bodyBattery: {
          ...bodyBattery,
          status: bodyBatteryStatus,
          deviation:
            bodyBattery.latest != null && bodyBattery.baseline != null
              ? deviationPct(bodyBattery.latest, bodyBattery.baseline)
              : null,
        },
        stress: {
          ...stress,
          status: assessLowerIsBetter(stress.latest, stress.baseline),
          deviation:
            stress.latest != null && stress.baseline != null
              ? deviationPct(stress.latest, stress.baseline)
              : null,
        },
        bodyComposition: {
          hasData: false,
          weightKg: null,
          bodyFatPct: null,
          message: "Connect a Garmin Index scale",
        },
      };
    }),

  /**
   * Intraday Body Battery curve for one day, plus what charged and drained
   * it. `date` defaults to the most recent day that has an intraday series —
   * Garmin backfills it with the rest of the day's stats, so "today" is
   * often still empty in the morning.
   */
  getEnergyBank: protectedProcedure
    .input(z.object({ date: z.string().optional() }).default({}))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const metric = input.date
        ? await ctx.db.query.DailyMetric.findFirst({
            where: and(
              eq(DailyMetric.userId, userId),
              eq(DailyMetric.date, input.date),
            ),
          })
        : await ctx.db.query.DailyMetric.findFirst({
            where: eq(DailyMetric.userId, userId),
            orderBy: desc(DailyMetric.date),
          });

      const series = metric?.bodyBatteryIntraday ?? [];
      if (!metric || series.length < 2) {
        return {
          date: metric?.date ?? null,
          series: [],
          stressSeries: [],
          activities: [],
          energyBank: {
            value: null,
            reason:
              "Noch keine Intraday-Daten für diesen Tag. Sie kommen mit dem nächsten Garmin-Sync.",
          },
        };
      }

      const dayStart = new Date(`${metric.date}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart.getTime() + 36 * 3600 * 1000);
      const activities = await ctx.db.query.Activity.findMany({
        where: and(
          eq(Activity.userId, userId),
          gte(
            Activity.startedAt,
            new Date(dayStart.getTime() - 12 * 3600 * 1000),
          ),
          lte(Activity.startedAt, dayEnd),
        ),
        orderBy: asc(Activity.startedAt),
      });

      const profile = await ctx.db.query.Profile.findFirst({
        where: eq(Profile.userId, userId),
      });

      const activityInputs = activities.map((a) => ({
        id: a.id,
        label: a.sportType,
        startTs: a.startedAt.getTime(),
        endTs:
          a.endedAt?.getTime() ??
          a.startedAt.getTime() + a.durationMinutes * 60_000,
      }));

      return {
        date: metric.date,
        series,
        stressSeries: metric.stressIntraday ?? [],
        activities: activityInputs,
        energyBank: computeEnergyBank({
          bodyBattery: series,
          stress: metric.stressIntraday,
          activities: activityInputs,
          timezone: resolveTimezone(profile?.timezone),
          sleepStartTime: metric.sleepStartTime,
          sleepEndTime: metric.sleepEndTime,
        }),
      };
    }),
} satisfies TRPCRouterRecord;
