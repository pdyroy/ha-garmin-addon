import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import type { db as Database } from "@acme/db/client";
import type { MovementPattern, StrengthRecordKind } from "@acme/engine";
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "@acme/db";
import {
  Activity,
  CustomExercise,
  GarminRaw,
  GarminStrengthImport,
  Profile,
  StrengthRoutine,
  StrengthSet,
} from "@acme/db/schema";
import {
  computeCoverage,
  computeRecords,
  detectRecords,
  EXERCISES,
  groupSessions,
  MAX_SETS_PER_EXERCISE,
  MOVEMENT_PATTERNS,
} from "@acme/engine";

import { mapGarminSets } from "../lib/garmin-strength";
import {
  dayInTimezone,
  localIsoDay,
  resolveTimezone,
  shiftIsoDay,
  weekStartOf,
} from "../lib/timezone";
import { protectedProcedure } from "../trpc";

// ---------------------------------------------------------------------------
// Strength log — sets, records, routines, movement pattern coverage
// ---------------------------------------------------------------------------
//
// Sets are entered here, live during the session, or imported from a Garmin
// strength activity that recorded them. Every procedure is protected and scoped to
// `ctx.session.user.id`: the add-on ships publicly, so an id is never read
// from the input, and no procedure can reach another user's rows even when
// handed a valid row id.

/** How much history coverage needs to resolve staleness beyond the window. */
const HISTORY_DAYS = 120;

/** Prefix of a logged set's exercise id when the exercise is the athlete's own. */
const CUSTOM_PREFIX = "custom-";

/**
 * Checked against the catalogue and the athlete's own exercises inside each
 * mutation (`requireExercise`): the column is free text, so an arbitrary
 * string would otherwise be stored and never resolve to a name again.
 */
const exerciseIdSchema = z.string().min(1).max(60);

const patternSchema = z.enum(MOVEMENT_PATTERNS).nullable();

interface KnownExercise {
  id: string;
  name: string;
  pattern: MovementPattern | null;
  custom: boolean;
}

/** The catalogue plus this athlete's own exercises, by id. */
async function loadExercises(
  db: typeof Database,
  userId: string,
): Promise<Map<string, KnownExercise>> {
  const custom = await db
    .select()
    .from(CustomExercise)
    .where(eq(CustomExercise.userId, userId));

  const known = new Map<string, KnownExercise>(
    EXERCISES.map((e) => [
      e.id,
      { id: e.id, name: e.name, pattern: e.pattern, custom: false },
    ]),
  );
  for (const row of custom) {
    const id = `${CUSTOM_PREFIX}${row.id}`;
    known.set(id, {
      id,
      name: row.name,
      pattern: patternSchema.safeParse(row.pattern).data ?? null,
      custom: true,
    });
  }
  return known;
}

function requireExercise(
  known: Map<string, KnownExercise>,
  id: string,
): KnownExercise {
  const exercise = known.get(id);
  if (!exercise) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Unbekannte Übung" });
  }
  return exercise;
}

/**
 * A single set. `reps` is required because every logged set is at least one
 * repetition; weight is absent for bodyweight work, and duration replaces
 * reps as the meaningful number for carries and planks.
 */
const setInputSchema = z.object({
  reps: z.number().int().min(1).max(500),
  weightKg: z.number().min(0).max(1000).nullish(),
  durationSeconds: z.number().int().min(1).max(3600).nullish(),
  rpe: z.number().min(1).max(10).nullish(),
});

/**
 * YYYY-MM-DD, parsed as UTC noon so a day never slips across a boundary.
 *
 * The round-trip is the actual check: `Date.parse("2026-02-30T12:00:00Z")`
 * does not fail, it rolls over to 2 March, and the set would then be filed
 * under a day the athlete never picked. Re-formatting and comparing rejects
 * every such date. The range bound keeps a typo'd year out of the log —
 * one day of slack ahead covers a timezone that is already past midnight.
 */
const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .refine(
    (day) => {
      // Zod runs every check in the chain, so this sees strings the regex
      // already rejected — and `toISOString()` throws on an unparseable
      // date rather than returning something to compare. Guard first.
      const parsed = new Date(`${day}T12:00:00Z`);
      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === day
      );
    },
    { message: "Not a real date" },
  )
  .refine(
    (day) => {
      const picked = Date.parse(`${day}T12:00:00Z`);
      const now = Date.now();
      return picked <= now + 86_400_000 && picked >= now - 3650 * 86_400_000;
    },
    { message: "Date must be within the last ten years and not in the future" },
  );

function dayToTimestamp(day: string): Date {
  return new Date(`${day}T12:00:00Z`);
}

function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86_400_000);
}

export const strengthRouter = {
  /** Pattern coverage over a rolling window, plus the nine tiles' state. */
  coverage: protectedProcedure
    .input(
      z
        .object({
          windowDays: z.number().int().min(1).max(90).default(7),
          staleAfterDays: z.number().int().min(1).max(90).default(10),
        })
        .default({ windowDays: 7, staleAfterDays: 10 }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [known, rows] = await Promise.all([
        loadExercises(ctx.db, userId),
        ctx.db
          .select({
            performedAt: StrengthSet.performedAt,
            exerciseId: StrengthSet.exerciseId,
          })
          .from(StrengthSet)
          .where(
            and(
              eq(StrengthSet.userId, userId),
              gte(StrengthSet.performedAt, daysAgo(HISTORY_DAYS)),
            ),
          ),
      ]);

      return computeCoverage(
        rows.map((row) => ({
          ...row,
          pattern: known.get(row.exerciseId)?.pattern ?? null,
        })),
        { windowDays: input.windowDays, staleAfterDays: input.staleAfterDays },
      );
    }),

  /** Every exercise that can be logged, most recently used first. */
  exercises: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [known, used] = await Promise.all([
      loadExercises(ctx.db, userId),
      ctx.db
        .select({
          exerciseId: StrengthSet.exerciseId,
          lastUsed: sql<Date>`max(${StrengthSet.performedAt})`,
        })
        .from(StrengthSet)
        .where(eq(StrengthSet.userId, userId))
        .groupBy(StrengthSet.exerciseId),
    ]);
    const lastUsed = new Map(
      used.map((u) => [u.exerciseId, isoDay(new Date(u.lastUsed))]),
    );

    return [...known.values()]
      .map((e) => ({ ...e, lastUsed: lastUsed.get(e.id) ?? null }))
      .sort(
        (a, b) =>
          (b.lastUsed ?? "").localeCompare(a.lastUsed ?? "") ||
          a.name.localeCompare(b.name, "de"),
      );
  }),

  createExercise: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(2).max(80),
        pattern: patternSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [row] = await ctx.db
        .insert(CustomExercise)
        .values({ userId: ctx.session.user.id, ...input })
        .returning({ id: CustomExercise.id });
      return { id: `${CUSTOM_PREFIX}${row!.id}` };
    }),

  /**
   * Removes one of the athlete's own exercises from the picker. Sets already
   * logged under it stay in the log — deleting a name must not delete work.
   */
  deleteExercise: protectedProcedure
    .input(z.object({ id: z.string().startsWith(CUSTOM_PREFIX) }))
    .mutation(async ({ ctx, input }) => {
      const uuid = z.uuid().safeParse(input.id.slice(CUSTOM_PREFIX.length));
      if (!uuid.success) throw new TRPCError({ code: "NOT_FOUND" });
      await ctx.db
        .delete(CustomExercise)
        .where(
          and(
            eq(CustomExercise.id, uuid.data),
            eq(CustomExercise.userId, ctx.session.user.id),
          ),
        );
      return { success: true };
    }),

  /**
   * One day's session: every logged exercise in log order, then any
   * `pending` ones the athlete has added but not logged a set for yet. Each
   * comes with the previous session's sets, which the log pre-fills from,
   * and the records the day's sets broke.
   */
  day: protectedProcedure
    .input(
      z.object({
        date: daySchema,
        pending: z.array(exerciseIdSchema).max(30).default([]),
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const start = new Date(`${input.date}T00:00:00Z`);
      const end = new Date(`${input.date}T23:59:59.999Z`);

      const [known, todays] = await Promise.all([
        loadExercises(ctx.db, userId),
        ctx.db
          .select()
          .from(StrengthSet)
          .where(
            and(
              eq(StrengthSet.userId, userId),
              gte(StrengthSet.performedAt, start),
              lte(StrengthSet.performedAt, end),
            ),
          )
          .orderBy(asc(StrengthSet.createdAt), asc(StrengthSet.setIndex)),
      ]);

      const ids = [
        ...new Set([...todays.map((r) => r.exerciseId), ...input.pending]),
      ];
      const earlier =
        ids.length === 0
          ? []
          : await ctx.db
              .select({
                exerciseId: StrengthSet.exerciseId,
                performedAt: StrengthSet.performedAt,
                reps: StrengthSet.reps,
                weightKg: StrengthSet.weightKg,
                durationSeconds: StrengthSet.durationSeconds,
              })
              .from(StrengthSet)
              .where(
                and(
                  eq(StrengthSet.userId, userId),
                  inArray(StrengthSet.exerciseId, ids),
                  lt(StrengthSet.performedAt, start),
                ),
              )
              .orderBy(asc(StrengthSet.performedAt), asc(StrengthSet.setIndex));

      return ids.map((exerciseId) => {
        const sets = todays
          .filter((r) => r.exerciseId === exerciseId)
          .sort((a, b) => a.setIndex - b.setIndex);
        const history = earlier.filter((r) => r.exerciseId === exerciseId);
        const previous = groupSessions(history).at(-1) ?? null;
        const exercise = known.get(exerciseId);
        return {
          exerciseId,
          name: exercise?.name ?? "Gelöschte Übung",
          pattern: exercise?.pattern ?? null,
          sets: sets.map((s) => ({
            reps: s.reps,
            weightKg: s.weightKg,
            durationSeconds: s.durationSeconds,
            rpe: s.rpe,
          })),
          previous,
          records: detectRecords(history, sets),
        };
      });
    }),

  /**
   * Replace one day's work on one exercise. The log sends the exercise's
   * whole set list every time a set is ticked off, so a replace is what it
   * means — a per-set upsert would leave deleted sets behind. Runs in a
   * transaction so a failed insert cannot wipe the previous entry.
   */
  logExercise: protectedProcedure
    .input(
      z.object({
        date: daySchema,
        exerciseId: exerciseIdSchema,
        sets: z.array(setInputSchema).max(MAX_SETS_PER_EXERCISE),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const performedAt = dayToTimestamp(input.date);
      const start = new Date(`${input.date}T00:00:00Z`);
      const end = new Date(`${input.date}T23:59:59.999Z`);
      const sameExercise = and(
        eq(StrengthSet.userId, userId),
        eq(StrengthSet.exerciseId, input.exerciseId),
      );

      // An id is accepted when it names an exercise — or when the athlete
      // already has sets under it. Deleting a custom exercise keeps its sets,
      // and those must stay correctable and removable.
      const known = await loadExercises(ctx.db, userId);
      if (!known.has(input.exerciseId)) {
        const [logged] = await ctx.db
          .select({ id: StrengthSet.id })
          .from(StrengthSet)
          .where(sameExercise)
          .limit(1);
        if (!logged) requireExercise(known, input.exerciseId);
      }

      await ctx.db.transaction(async (tx) => {
        await tx
          .delete(StrengthSet)
          .where(
            and(
              sameExercise,
              gte(StrengthSet.performedAt, start),
              lte(StrengthSet.performedAt, end),
            ),
          );
        if (input.sets.length === 0) return;
        await tx.insert(StrengthSet).values(
          input.sets.map((set, index) => ({
            userId,
            performedAt,
            exerciseId: input.exerciseId,
            setIndex: index + 1,
            reps: set.reps,
            weightKg: set.weightKg ?? null,
            durationSeconds: set.durationSeconds ?? null,
            rpe: set.rpe ?? null,
          })),
        );
      });

      const history = await ctx.db
        .select({
          performedAt: StrengthSet.performedAt,
          reps: StrengthSet.reps,
          weightKg: StrengthSet.weightKg,
        })
        .from(StrengthSet)
        .where(and(sameExercise, lt(StrengthSet.performedAt, start)));
      const records: StrengthRecordKind[] = detectRecords(
        history,
        input.sets.map((set) => ({
          performedAt,
          reps: set.reps,
          weightKg: set.weightKg ?? null,
        })),
      );

      return { saved: input.sets.length, records };
    }),

  /** One exercise over time: every session, and the all-time records. */
  exercise: protectedProcedure
    .input(z.object({ exerciseId: exerciseIdSchema }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [known, rows] = await Promise.all([
        loadExercises(ctx.db, userId),
        ctx.db
          .select({
            performedAt: StrengthSet.performedAt,
            reps: StrengthSet.reps,
            weightKg: StrengthSet.weightKg,
            durationSeconds: StrengthSet.durationSeconds,
          })
          .from(StrengthSet)
          .where(
            and(
              eq(StrengthSet.userId, userId),
              eq(StrengthSet.exerciseId, input.exerciseId),
            ),
          )
          .orderBy(asc(StrengthSet.performedAt), asc(StrengthSet.setIndex)),
      ]);
      const exercise = known.get(input.exerciseId);

      return {
        exerciseId: input.exerciseId,
        name: exercise?.name ?? "Gelöschte Übung",
        pattern: exercise?.pattern ?? null,
        custom: exercise?.custom ?? false,
        sessions: groupSessions(rows),
        records: computeRecords(rows),
      };
    }),

  /**
   * The log at a glance: recent sessions, weekly volume, and the records set
   * along the way.
   *
   * ponytail: reads every set the athlete ever logged and replays the records
   * per exercise. A few thousand rows for one person; cache per exercise if a
   * log ever outgrows that.
   */
  overview: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [known, rows, pending, profile] = await Promise.all([
      loadExercises(ctx.db, userId),
      ctx.db
        .select({
          performedAt: StrengthSet.performedAt,
          exerciseId: StrengthSet.exerciseId,
          reps: StrengthSet.reps,
          weightKg: StrengthSet.weightKg,
        })
        .from(StrengthSet)
        .where(eq(StrengthSet.userId, userId))
        .orderBy(asc(StrengthSet.performedAt)),
      pendingGarminImports(ctx.db, userId),
      ctx.db.query.Profile.findFirst({
        where: eq(Profile.userId, userId),
        columns: { timezone: true },
      }),
    ]);

    const byExercise = new Map<string, typeof rows>();
    for (const row of rows) {
      const bucket = byExercise.get(row.exerciseId) ?? [];
      bucket.push(row);
      byExercise.set(row.exerciseId, bucket);
    }

    const records: {
      date: string;
      exerciseId: string;
      name: string;
      kinds: StrengthRecordKind[];
      topWeightKg: number | null;
      /** Most repetitions in one set — the figure for bodyweight work. */
      topReps: number;
    }[] = [];
    for (const [exerciseId, sets] of byExercise) {
      const sessions = groupSessions(sets);
      const seen: typeof sets = [];
      for (const session of sessions) {
        const today = sets.filter(
          (s) => isoDay(s.performedAt) === session.date,
        );
        const kinds = detectRecords(seen, today);
        if (kinds.length > 0) {
          records.push({
            date: session.date,
            exerciseId,
            name: known.get(exerciseId)?.name ?? "Gelöschte Übung",
            kinds,
            topWeightKg: session.topWeightKg,
            topReps: Math.max(...session.sets.map((s) => s.reps)),
          });
        }
        seen.push(...today);
      }
    }
    records.sort((a, b) => b.date.localeCompare(a.date));

    const days = new Map<
      string,
      { exercises: Set<string>; sets: number; volumeKg: number }
    >();
    for (const row of rows) {
      const day = isoDay(row.performedAt);
      const agg = days.get(day) ?? {
        exercises: new Set<string>(),
        sets: 0,
        volumeKg: 0,
      };
      agg.exercises.add(row.exerciseId);
      agg.sets += 1;
      agg.volumeKg += (row.weightKg ?? 0) * row.reps;
      days.set(day, agg);
    }
    const sessions = [...days.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, agg]) => ({
        date,
        exercises: [...agg.exercises].map(
          (id) => known.get(id)?.name ?? "Gelöschte Übung",
        ),
        sets: agg.sets,
        volumeKg: agg.volumeKg,
        records: records.filter((r) => r.date === date).length,
      }));

    // Twelve weeks, oldest first, empty weeks included so the chart shows gaps.
    // "This week" is the athlete's, not the server's UTC one.
    const thisWeek = weekStartOf(localIsoDay(0, profile?.timezone));
    const weeks = Array.from({ length: 12 }, (_, i) => {
      const start = shiftIsoDay(thisWeek, -(11 - i) * 7);
      const inWeek = sessions.filter((s) => weekStartOf(s.date) === start);
      return {
        weekStart: start,
        sessions: inWeek.length,
        sets: inWeek.reduce((sum, s) => sum + s.sets, 0),
        volumeKg: inWeek.reduce((sum, s) => sum + s.volumeKg, 0),
      };
    });

    return {
      sessions: sessions.slice(0, 30),
      weeks,
      records: records.slice(0, 12),
      totalSessions: sessions.length,
      garminPending: pending.length,
    };
  }),

  routines: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [known, rows] = await Promise.all([
      loadExercises(ctx.db, userId),
      ctx.db
        .select()
        .from(StrengthRoutine)
        .where(eq(StrengthRoutine.userId, userId))
        .orderBy(asc(StrengthRoutine.createdAt)),
    ]);
    // An exercise deleted since the routine was saved drops out of it.
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        exercises: row.exercises.flatMap((e) => {
          const exercise = known.get(e.exerciseId);
          return exercise ? [{ ...e, name: exercise.name }] : [];
        }),
      }))
      .filter((routine) => routine.exercises.length > 0);
  }),

  /** Create a routine, or overwrite one when `id` is given. */
  saveRoutine: protectedProcedure
    .input(
      z.object({
        id: z.uuid().optional(),
        name: z.string().trim().min(1).max(80),
        exercises: z
          .array(
            z.object({
              exerciseId: exerciseIdSchema,
              sets: z.number().int().min(1).max(MAX_SETS_PER_EXERCISE),
            }),
          )
          .min(1)
          .max(30),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const known = await loadExercises(ctx.db, userId);
      // A day can still hold sets of a deleted exercise; saving that day as
      // a routine keeps the rest instead of failing on it.
      const exercises = input.exercises.filter((e) => known.has(e.exerciseId));
      if (exercises.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Unbekannte Übung",
        });
      }

      if (input.id) {
        const updated = await ctx.db
          .update(StrengthRoutine)
          .set({ name: input.name, exercises })
          .where(
            and(
              eq(StrengthRoutine.id, input.id),
              eq(StrengthRoutine.userId, userId),
            ),
          )
          .returning({ id: StrengthRoutine.id });
        if (updated.length === 0) throw new TRPCError({ code: "NOT_FOUND" });
        return { id: input.id };
      }
      const [row] = await ctx.db
        .insert(StrengthRoutine)
        .values({ userId, name: input.name, exercises })
        .returning({ id: StrengthRoutine.id });
      return { id: row!.id };
    }),

  deleteRoutine: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(StrengthRoutine)
        .where(
          and(
            eq(StrengthRoutine.id, input.id),
            eq(StrengthRoutine.userId, ctx.session.user.id),
          ),
        );
      return { success: true };
    }),

  /**
   * Copy the sets a Garmin watch recorded into the log. Every activity is
   * imported once and recorded in `garmin_strength_import`, so running this
   * twice is safe and sets the athlete corrected or deleted afterwards never
   * come back.
   */
  importGarmin: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [pending, known, profile] = await Promise.all([
      pendingGarminImports(ctx.db, userId),
      loadExercises(ctx.db, userId),
      ctx.db.query.Profile.findFirst({
        where: eq(Profile.userId, userId),
        columns: { timezone: true },
      }),
    ]);
    const timezone = resolveTimezone(profile?.timezone);
    const customByName = new Map(
      [...known.values()]
        .filter((e) => e.custom)
        .map((e) => [e.name.toLowerCase(), e.id]),
    );

    let imported = 0;
    for (const activity of pending) {
      const sets = mapGarminSets(activity.payload);
      if (sets.length === 0) continue;

      // Filed under the athlete's calendar day, like sets typed in by hand.
      const performedAt = dayToTimestamp(
        dayInTimezone(activity.startedAt, timezone),
      );
      // Continue after what is already logged for that day, so imported sets
      // never share a set number with sets typed in by hand.
      const existing = await ctx.db
        .select({
          exerciseId: StrengthSet.exerciseId,
          last: sql<number>`max(${StrengthSet.setIndex})`.mapWith(Number),
        })
        .from(StrengthSet)
        .where(
          and(
            eq(StrengthSet.userId, userId),
            eq(StrengthSet.performedAt, performedAt),
          ),
        )
        .groupBy(StrengthSet.exerciseId);
      const counters = new Map(existing.map((e) => [e.exerciseId, e.last]));
      const values: (typeof StrengthSet.$inferInsert)[] = [];
      for (const set of sets) {
        let exerciseId = set.exerciseId;
        if (!exerciseId) {
          exerciseId = customByName.get(set.name.toLowerCase()) ?? null;
          if (!exerciseId) {
            const [row] = await ctx.db
              .insert(CustomExercise)
              .values({ userId, name: set.name, pattern: null })
              .returning({ id: CustomExercise.id });
            exerciseId = `${CUSTOM_PREFIX}${row!.id}`;
            customByName.set(set.name.toLowerCase(), exerciseId);
          }
        }
        const setIndex = (counters.get(exerciseId) ?? 0) + 1;
        if (setIndex > MAX_SETS_PER_EXERCISE) continue;
        counters.set(exerciseId, setIndex);
        values.push({
          userId,
          performedAt,
          exerciseId,
          setIndex,
          reps: set.reps,
          weightKg: set.weightKg,
          durationSeconds: set.durationSeconds,
          garminActivityId: activity.garminActivityId,
        });
      }
      await ctx.db.transaction(async (tx) => {
        await tx
          .insert(GarminStrengthImport)
          .values({ userId, garminActivityId: activity.garminActivityId })
          .onConflictDoNothing();
        if (values.length > 0) await tx.insert(StrengthSet).values(values);
      });
      imported += values.length;
    }

    return { sessions: pending.length, sets: imported };
  }),
} satisfies TRPCRouterRecord;

/** Garmin activities that carry recorded sets and are not in the log yet. */
async function pendingGarminImports(db: typeof Database, userId: string) {
  const [raw, done, tagged] = await Promise.all([
    db
      .select({
        garminActivityId: GarminRaw.scopeKey,
        payload: GarminRaw.payload,
        startedAt: Activity.startedAt,
      })
      .from(GarminRaw)
      .innerJoin(
        Activity,
        and(
          eq(Activity.garminActivityId, GarminRaw.scopeKey),
          eq(Activity.userId, userId),
        ),
      )
      .where(
        and(
          eq(GarminRaw.userId, userId),
          eq(GarminRaw.endpoint, "activity_exercise_sets"),
        ),
      )
      .orderBy(desc(Activity.startedAt)),
    db
      .select({ garminActivityId: GarminStrengthImport.garminActivityId })
      .from(GarminStrengthImport)
      .where(eq(GarminStrengthImport.userId, userId)),
    // Imports made before the ledger existed are only known by their rows.
    db
      .selectDistinct({ garminActivityId: StrengthSet.garminActivityId })
      .from(StrengthSet)
      .where(eq(StrengthSet.userId, userId)),
  ]);
  const imported = new Set([...done, ...tagged].map((d) => d.garminActivityId));
  return raw.filter(
    (r) =>
      !imported.has(r.garminActivityId) && mapGarminSets(r.payload).length > 0,
  );
}
