/**
 * STRENGTH RECORDS
 *
 * What a lifting log is for: knowing whether today's set was the best one
 * yet. Four records per exercise, the same four the established logs track:
 *
 *   weight  — heaviest load moved for at least one repetition
 *   e1rm    — best estimated one-repetition maximum
 *   reps    — most repetitions in one set (the record that matters for
 *             bodyweight work, where load never changes)
 *   volume  — most load × repetitions in one session
 *
 * The estimate is Epley's: 1RM = w · (1 + reps / 30). It is exact at one
 * repetition by definition and drifts above ten, so sets beyond
 * MAX_E1RM_REPS are left out of the estimate rather than reported as a
 * number nobody could lift.
 *
 * Ref: Epley B. Poundage chart. Boyd Epley Workout. Lincoln, NE, 1985.
 * Ref: LeSuer DA et al. The accuracy of prediction equations for estimating
 *      1-RM performance in the bench press, squat, and deadlift.
 *      J Strength Cond Res 1997;11(4):211-213.
 */

/** Above this the Epley estimate overshoots; such sets do not set an e1RM. */
export const MAX_E1RM_REPS = 12;

/** Structural, so a database row can be handed over as-is. */
export interface StrengthSetInput {
  performedAt: Date | string;
  reps: number;
  /** Null for bodyweight work. */
  weightKg: number | null;
  /** Seconds under load, for holds and carries. Passed through, not scored. */
  durationSeconds?: number | null;
}

export type StrengthRecordKind = "weight" | "e1rm" | "reps" | "volume";

export interface StrengthSession {
  /** YYYY-MM-DD (UTC), the day the sets are filed under. */
  date: string;
  sets: {
    reps: number;
    weightKg: number | null;
    durationSeconds: number | null;
  }[];
  topWeightKg: number | null;
  /** Best estimate of the day, null when no set qualifies. */
  e1rmKg: number | null;
  volumeKg: number;
  totalReps: number;
}

export interface StrengthRecords {
  weight: { weightKg: number; reps: number; date: string } | null;
  e1rm: { e1rmKg: number; weightKg: number; reps: number; date: string } | null;
  reps: { reps: number; weightKg: number | null; date: string } | null;
  volume: { volumeKg: number; date: string } | null;
  /**
   * Rep maxes: the heaviest load moved for at least n repetitions, n = 1…10.
   * Entries without a qualifying set are omitted.
   */
  repMaxes: { reps: number; weightKg: number; date: string }[];
}

/** Epley estimate in kg, or null when the set cannot support one. */
export function estimate1Rm(
  weightKg: number | null,
  reps: number,
): number | null {
  if (weightKg == null || weightKg <= 0) return null;
  if (!Number.isFinite(reps) || reps < 1 || reps > MAX_E1RM_REPS) return null;
  return reps === 1 ? weightKg : weightKg * (1 + reps / 30);
}

function isoDay(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().slice(0, 10);
}

/** One exercise's sets, grouped into sessions by day, oldest first. */
export function groupSessions(sets: StrengthSetInput[]): StrengthSession[] {
  const byDay = new Map<string, StrengthSession>();
  for (const set of sets) {
    const date = isoDay(set.performedAt);
    let session = byDay.get(date);
    if (!session) {
      session = {
        date,
        sets: [],
        topWeightKg: null,
        e1rmKg: null,
        volumeKg: 0,
        totalReps: 0,
      };
      byDay.set(date, session);
    }
    session.sets.push({
      reps: set.reps,
      weightKg: set.weightKg,
      durationSeconds: set.durationSeconds ?? null,
    });
    session.totalReps += set.reps;
    if (set.weightKg != null) {
      session.volumeKg += set.weightKg * set.reps;
      if (session.topWeightKg == null || set.weightKg > session.topWeightKg) {
        session.topWeightKg = set.weightKg;
      }
    }
    const e1rm = estimate1Rm(set.weightKg, set.reps);
    if (e1rm != null && (session.e1rmKg == null || e1rm > session.e1rmKg)) {
      session.e1rmKg = e1rm;
    }
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** All-time records for one exercise. The earliest date wins a tie. */
export function computeRecords(sets: StrengthSetInput[]): StrengthRecords {
  const records: StrengthRecords = {
    weight: null,
    e1rm: null,
    reps: null,
    volume: null,
    repMaxes: [],
  };
  const repMax = new Map<number, { weightKg: number; date: string }>();

  for (const session of groupSessions(sets)) {
    const { date } = session;
    for (const set of session.sets) {
      if (set.reps < 1) continue;
      if (records.reps == null || set.reps > records.reps.reps) {
        records.reps = { reps: set.reps, weightKg: set.weightKg, date };
      }
      if (set.weightKg == null || set.weightKg <= 0) continue;

      if (records.weight == null || set.weightKg > records.weight.weightKg) {
        records.weight = { weightKg: set.weightKg, reps: set.reps, date };
      }
      const e1rm = estimate1Rm(set.weightKg, set.reps);
      if (
        e1rm != null &&
        (records.e1rm == null || e1rm > records.e1rm.e1rmKg)
      ) {
        records.e1rm = {
          e1rmKg: e1rm,
          weightKg: set.weightKg,
          reps: set.reps,
          date,
        };
      }
      for (let n = 1; n <= Math.min(set.reps, 10); n += 1) {
        const best = repMax.get(n);
        if (!best || set.weightKg > best.weightKg) {
          repMax.set(n, { weightKg: set.weightKg, date });
        }
      }
    }
    if (
      session.volumeKg > 0 &&
      (records.volume == null || session.volumeKg > records.volume.volumeKg)
    ) {
      records.volume = { volumeKg: session.volumeKg, date };
    }
  }

  records.repMaxes = [...repMax.entries()]
    .sort(([a], [b]) => a - b)
    .map(([reps, best]) => ({ reps, ...best }));
  return records;
}

/**
 * Which records one session broke, against everything logged before it.
 *
 * A first session sets no record: with nothing to beat, flagging every lift
 * as a best would make the badge meaningless from day one. `reps` only counts
 * for unloaded work — on a loaded lift, more repetitions at a lighter weight
 * is not a record, and the rep maxes already capture the real ones.
 */
export function detectRecords(
  previous: StrengthSetInput[],
  session: StrengthSetInput[],
): StrengthRecordKind[] {
  if (previous.length === 0 || session.length === 0) return [];
  const before = computeRecords(previous);
  const now = computeRecords(session);
  const broken: StrengthRecordKind[] = [];

  if (
    now.weight &&
    before.weight &&
    now.weight.weightKg > before.weight.weightKg
  ) {
    broken.push("weight");
  }
  if (now.e1rm && before.e1rm && now.e1rm.e1rmKg > before.e1rm.e1rmKg + 1e-9) {
    broken.push("e1rm");
  }
  if (
    now.volume &&
    before.volume &&
    now.volume.volumeKg > before.volume.volumeKg
  ) {
    broken.push("volume");
  }
  const unloaded = !before.weight && !now.weight;
  if (unloaded && now.reps && before.reps && now.reps.reps > before.reps.reps) {
    broken.push("reps");
  }
  return broken;
}
