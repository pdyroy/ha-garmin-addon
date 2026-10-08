import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, gte, max } from "@acme/db";
import { DailyMetric } from "@acme/db/schema";

import { localIsoDay } from "../lib/timezone";
import { protectedProcedure } from "../trpc";

export const garminRouter = {
  /**
   * How fresh the synced data is: when the newest daily row was written and
   * which calendar day it covers. Drives the sync indicator in the app shell.
   */
  getSyncState: protectedProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({
        syncedAt: max(DailyMetric.syncedAt),
        latestDate: max(DailyMetric.date),
      })
      .from(DailyMetric)
      .where(eq(DailyMetric.userId, ctx.session.user.id));
    return {
      syncedAt: row?.syncedAt ?? null,
      latestDate: row?.latestDate ?? null,
      today: localIsoDay(),
    };
  }),

  getTrainingSummary: protectedProcedure
    .input(z.object({ days: z.number().min(1).max(30).default(14) }).optional())
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const days = input?.days ?? 14;

      // A `days=N` window is today plus the N-1 days before it.
      const sinceStr = localIsoDay(days - 1);

      const rows = await ctx.db
        .select({
          date: DailyMetric.date,
          hrv: DailyMetric.hrv,
          garminTrainingReadiness: DailyMetric.garminTrainingReadiness,
          garminTrainingReadinessLevel:
            DailyMetric.garminTrainingReadinessLevel,
          garminTrainingLoad: DailyMetric.garminTrainingLoad,
          garminTrainingStatus: DailyMetric.garminTrainingStatus,
          garminLoadFocus: DailyMetric.garminLoadFocus,
          garminRecoveryHours: DailyMetric.garminRecoveryHours,
        })
        .from(DailyMetric)
        .where(
          and(eq(DailyMetric.userId, userId), gte(DailyMetric.date, sinceStr)),
        )
        .orderBy(desc(DailyMetric.date));

      // Build a "latest non-null" view for each Garmin Firstbeat field.
      // Watches only publish today's training-readiness / status / recovery
      // after the next morning sync, so today's daily_metric row often has
      // all of these as NULL even though yesterday's row is populated. The
      // UI's "Garmin Native" card was rendering all em-dashes because it
      // pulled `rows[0]` (today) verbatim. Fall back per-field to the most
      // recent date in the window that actually has data.
      function latestNonNullRow<K extends keyof (typeof rows)[number]>(
        key: K,
      ): (typeof rows)[number] | null {
        for (const row of rows) {
          const v = row[key];
          if (v != null) return row;
        }
        return null;
      }

      const readinessRow = latestNonNullRow("garminTrainingReadiness");
      const readinessLevelRow = latestNonNullRow(
        "garminTrainingReadinessLevel",
      );
      const trainingLoadRow = latestNonNullRow("garminTrainingLoad");
      const trainingStatusRow = latestNonNullRow("garminTrainingStatus");
      const loadFocusRow = latestNonNullRow("garminLoadFocus");
      const recoveryHoursRow = latestNonNullRow("garminRecoveryHours");

      const latest = rows[0]
        ? {
            ...rows[0],
            garminTrainingReadiness:
              readinessRow?.garminTrainingReadiness ?? null,
            garminTrainingReadinessLevel:
              readinessLevelRow?.garminTrainingReadinessLevel ?? null,
            garminTrainingLoad: trainingLoadRow?.garminTrainingLoad ?? null,
            garminTrainingStatus:
              trainingStatusRow?.garminTrainingStatus ?? null,
            garminLoadFocus: loadFocusRow?.garminLoadFocus ?? null,
            garminRecoveryHours: recoveryHoursRow?.garminRecoveryHours ?? null,
          }
        : null;
      const latestDates = {
        garminTrainingReadiness: readinessRow?.date ?? null,
        garminTrainingReadinessLevel: readinessLevelRow?.date ?? null,
        garminTrainingLoad: trainingLoadRow?.date ?? null,
        garminTrainingStatus: trainingStatusRow?.date ?? null,
        garminLoadFocus: loadFocusRow?.date ?? null,
        garminRecoveryHours: recoveryHoursRow?.date ?? null,
      };
      const hrvSeries = rows
        .filter((r) => r.hrv != null)
        .map((r) => ({ date: r.date, hrv: r.hrv! }))
        .reverse();
      const hrvAvg =
        hrvSeries.length > 0
          ? hrvSeries.reduce((s, r) => s + r.hrv, 0) / hrvSeries.length
          : null;
      // Use the most recent NON-NULL HRV reading rather than `latest.hrv` so
      // the trend doesn't disappear on days that lack an HRV measurement.
      const hrvLatest =
        hrvSeries.length > 0 ? hrvSeries[hrvSeries.length - 1]!.hrv : null;
      const hrvTrend =
        hrvAvg != null && hrvLatest != null
          ? hrvLatest > hrvAvg * 1.05
            ? "rising"
            : hrvLatest < hrvAvg * 0.95
              ? "falling"
              : "stable"
          : null;

      return {
        days,
        latest,
        latestDates,
        hrvSeries,
        hrvAvg: hrvAvg != null ? Math.round(hrvAvg * 10) / 10 : null,
        hrvTrend,
        computedAt: new Date(),
      };
    }),
} satisfies TRPCRouterRecord;
