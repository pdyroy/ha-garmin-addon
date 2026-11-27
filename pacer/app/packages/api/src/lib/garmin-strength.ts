/**
 * Garmin strength sets → the strength log.
 *
 * A watch that records a strength activity stores each set with a
 * repetition count, a weight and Garmin's guess at the exercise. The sync
 * lands that verbatim in `garmin_raw` (endpoint `activity_exercise_sets`);
 * this turns it into rows the log understands, so nothing is typed twice.
 *
 * ponytail: the name table below is written against Garmin's published
 * exercise enums, not against a captured response. An exercise it does not
 * recognise is not dropped — it comes through under its Garmin name and
 * becomes one of the athlete's own exercises — and the raw payload stays in
 * garmin_raw, so the table can be extended without re-syncing anything.
 */

export interface GarminMappedSet {
  /** A catalogue slug, or null when `name` should become a custom exercise. */
  exerciseId: string | null;
  /** Display name for an exercise the catalogue does not have. */
  name: string;
  reps: number;
  weightKg: number | null;
  durationSeconds: number | null;
}

/** First match wins, so the specific names sit above the general ones. */
const BY_NAME: [RegExp, string][] = [
  [/GOBLET_SQUAT/, "goblet-squat"],
  [/FRONT_SQUAT/, "front-squat"],
  [/HACK_SQUAT/, "hack-squat"],
  [/BULGARIAN|REAR_FOOT_ELEVATED/, "bulgarian-split-squat"],
  [/SPLIT_SQUAT/, "split-squat"],
  [/LEG_PRESS/, "leg-press"],
  [/LEG_EXTENSION/, "leg-extension"],
  [/STEP_UP/, "step-up"],
  [/SINGLE_LEG.*DEADLIFT/, "single-leg-rdl"],
  [/ROMANIAN_DEADLIFT|STIFF_LEG/, "romanian-deadlift"],
  [/SUMO_DEADLIFT/, "sumo-deadlift"],
  [/TRAP_BAR/, "trap-bar-deadlift"],
  [/GOOD_MORNING/, "good-morning"],
  [/KETTLEBELL_SWING/, "kettlebell-swing"],
  [/HIP_THRUST|GLUTE_BRIDGE/, "hip-thrust"],
  [/INCLINE.*BENCH_PRESS/, "incline-bench-press"],
  [/DUMBBELL_BENCH_PRESS/, "dumbbell-bench-press"],
  [/CHEST_PRESS/, "chest-press-machine"],
  [/DIP$|_DIP_|^DIP/, "dip"],
  [/DUMBBELL_SHOULDER_PRESS|ARNOLD_PRESS/, "dumbbell-shoulder-press"],
  [/LAT_PULLDOWN|PULLDOWN/, "lat-pulldown"],
  [/CHIN_UP/, "chin-up"],
  [/INVERTED_ROW/, "inverted-row"],
  [/SEATED_CABLE_ROW|CABLE_ROW/, "seated-cable-row"],
  [/T_BAR_ROW/, "t-bar-row"],
  [/ONE_ARM.*ROW|SINGLE_ARM.*ROW|DUMBBELL_ROW/, "single-arm-row"],
  [/FACE_PULL/, "face-pull"],
  [/HAMMER_CURL/, "hammer-curl"],
  [/SKULL_CRUSHER|LYING_TRICEPS/, "skull-crusher"],
  [/REVERSE_FLY|REAR_DELT/, "rear-delt-fly"],
  [/SIDE_PLANK/, "side-plank"],
  [/RUSSIAN_TWIST/, "russian-twist"],
  [/PALLOF/, "pallof-press"],
  [/DEAD_BUG/, "dead-bug"],
  [/AB_WHEEL|ROLLOUT/, "ab-wheel"],
  [/HANGING.*RAISE/, "hanging-leg-raise"],
  [/SUITCASE/, "suitcase-carry"],
  [/OVERHEAD_CARRY/, "overhead-carry"],
];

const BY_CATEGORY: Record<string, string> = {
  BENCH_PRESS: "bench-press",
  SQUAT: "back-squat",
  DEADLIFT: "deadlift",
  LUNGE: "walking-lunge",
  PUSH_UP: "push-up",
  PULL_UP: "pull-up",
  ROW: "barbell-row",
  SHOULDER_PRESS: "overhead-press",
  CURL: "biceps-curl",
  TRICEPS_EXTENSION: "triceps-pushdown",
  LATERAL_RAISE: "lateral-raise",
  FLYE: "chest-fly",
  SHRUG: "shrug",
  CALF_RAISE: "calf-raise",
  LEG_CURL: "leg-curl",
  HIP_RAISE: "hip-thrust",
  HIP_SWING: "kettlebell-swing",
  HYPEREXTENSION: "back-extension",
  PLANK: "plank",
  CRUNCH: "crunch",
  SIT_UP: "crunch",
  LEG_RAISE: "hanging-leg-raise",
  CARRY: "farmers-carry",
  CHOP: "cable-woodchop",
};

/** "BARBELL_HANG_CLEAN" → "Barbell Hang Clean". */
function titleCase(enumName: string): string {
  return enumName
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

/** The work sets of one `get_activity_exercise_sets` payload, in order. */
export function mapGarminSets(payload: unknown): GarminMappedSet[] {
  if (payload == null || typeof payload !== "object") return [];
  const sets = (payload as Record<string, unknown>).exerciseSets;
  if (!Array.isArray(sets)) return [];

  const mapped: GarminMappedSet[] = [];
  for (const raw of sets) {
    if (raw == null || typeof raw !== "object") continue;
    const set = raw as Record<string, unknown>;
    if (set.setType !== "ACTIVE") continue;

    const guess = Array.isArray(set.exercises)
      ? (set.exercises[0] as Record<string, unknown> | undefined)
      : undefined;
    const category = typeof guess?.category === "string" ? guess.category : "";
    const name = typeof guess?.name === "string" ? guess.name : "";
    // Garmin files unrecognised movement under UNKNOWN; without a name there
    // is nothing to file the set under.
    if (!name && (!category || category === "UNKNOWN")) continue;

    const reps =
      typeof set.repetitionCount === "number" ? set.repetitionCount : 0;
    const duration = typeof set.duration === "number" ? set.duration : 0;
    // Timed holds come without a count; the log needs at least one rep.
    if (reps < 1 && duration < 1) continue;
    const grams = typeof set.weight === "number" ? set.weight : 0;

    const exerciseId =
      BY_NAME.find(([pattern]) => pattern.test(name))?.[1] ??
      BY_CATEGORY[category] ??
      null;

    mapped.push({
      exerciseId,
      name: titleCase(name || category),
      reps: Math.min(500, Math.max(1, Math.round(reps))),
      weightKg: grams > 0 ? Math.round(grams / 100) / 10 : null,
      durationSeconds:
        reps < 1 ? Math.min(3600, Math.max(1, Math.round(duration))) : null,
    });
  }
  return mapped;
}
