import { describe, expect, it } from "vitest";

import { mapGarminSets } from "./garmin-strength";

const active = (
  category: string,
  name: string,
  repetitionCount: number | null,
  weight: number | null,
  duration = 30,
) => ({
  setType: "ACTIVE",
  exercises: [{ category, name, probability: 95 }],
  repetitionCount,
  weight,
  duration,
});

describe("mapGarminSets", () => {
  it("maps work sets and skips rests", () => {
    const sets = mapGarminSets({
      exerciseSets: [
        active("BENCH_PRESS", "BARBELL_BENCH_PRESS", 8, 60000),
        { setType: "REST", duration: 90 },
        active("SQUAT", "GOBLET_SQUAT", 12, 20000),
      ],
    });
    expect(sets).toEqual([
      expect.objectContaining({
        exerciseId: "bench-press",
        reps: 8,
        weightKg: 60,
      }),
      expect.objectContaining({
        exerciseId: "goblet-squat",
        reps: 12,
        weightKg: 20,
      }),
    ]);
  });

  it("keeps an unknown exercise under its Garmin name", () => {
    const [set] = mapGarminSets({
      exerciseSets: [active("OLYMPIC_LIFT", "BARBELL_HANG_CLEAN", 3, 62500)],
    });
    expect(set).toMatchObject({
      exerciseId: null,
      name: "Barbell Hang Clean",
      weightKg: 62.5,
    });
  });

  it("turns a timed hold into one repetition with a duration", () => {
    const [set] = mapGarminSets({
      exerciseSets: [active("PLANK", "PLANK", null, null, 61.4)],
    });
    expect(set).toMatchObject({
      exerciseId: "plank",
      reps: 1,
      weightKg: null,
      durationSeconds: 61,
    });
  });

  it("ignores sets Garmin could not identify, and malformed payloads", () => {
    expect(
      mapGarminSets({ exerciseSets: [active("UNKNOWN", "", 10, 20000)] }),
    ).toEqual([]);
    expect(mapGarminSets(null)).toEqual([]);
    expect(mapGarminSets({ exerciseSets: "nope" })).toEqual([]);
  });
});
