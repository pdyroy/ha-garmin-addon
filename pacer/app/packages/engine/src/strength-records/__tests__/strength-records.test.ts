import { describe, expect, it } from "vitest";

import {
  computeRecords,
  detectRecords,
  estimate1Rm,
  groupSessions,
} from "../index";

const set = (day: string, weightKg: number | null, reps: number) => ({
  performedAt: `${day}T12:00:00Z`,
  weightKg,
  reps,
});

describe("estimate1Rm", () => {
  it("is the weight itself at one repetition", () => {
    expect(estimate1Rm(100, 1)).toBe(100);
  });
  it("follows Epley", () => {
    expect(estimate1Rm(100, 6)).toBeCloseTo(120, 5);
  });
  it("refuses bodyweight sets and high-rep sets", () => {
    expect(estimate1Rm(null, 8)).toBeNull();
    expect(estimate1Rm(40, 20)).toBeNull();
  });
});

describe("computeRecords", () => {
  const history = [
    set("2026-01-05", 80, 8),
    set("2026-01-05", 80, 7),
    set("2026-01-12", 90, 3),
    set("2026-01-19", 85, 6),
  ];

  it("finds each record on the day it was set", () => {
    const r = computeRecords(history);
    expect(r.weight).toMatchObject({ weightKg: 90, date: "2026-01-12" });
    // 80 × 8 → 101.3 beats 90 × 3 → 99 and 85 × 6 → 102 beats both.
    expect(r.e1rm).toMatchObject({ weightKg: 85, reps: 6, date: "2026-01-19" });
    expect(r.volume).toMatchObject({ volumeKg: 1200, date: "2026-01-05" });
  });

  it("builds rep maxes as 'at least n repetitions'", () => {
    const r = computeRecords(history);
    const at = (n: number) => r.repMaxes.find((m) => m.reps === n)?.weightKg;
    expect(at(1)).toBe(90);
    expect(at(3)).toBe(90);
    expect(at(6)).toBe(85);
    expect(at(8)).toBe(80);
    expect(at(9)).toBeUndefined();
  });

  it("groups sets into sessions by day", () => {
    const sessions = groupSessions(history);
    expect(sessions.map((s) => s.date)).toEqual([
      "2026-01-05",
      "2026-01-12",
      "2026-01-19",
    ]);
    expect(sessions[0]).toMatchObject({ topWeightKg: 80, totalReps: 15 });
  });
});

describe("detectRecords", () => {
  const previous = [set("2026-01-05", 80, 8), set("2026-01-12", 90, 3)];

  it("flags nothing on the very first session", () => {
    expect(detectRecords([], [set("2026-01-05", 80, 8)])).toEqual([]);
  });

  it("flags a heavier single as a weight record only", () => {
    expect(detectRecords(previous, [set("2026-01-19", 92.5, 1)])).toEqual([
      "weight",
    ]);
  });

  it("flags a better estimate without a heavier bar", () => {
    expect(detectRecords(previous, [set("2026-01-19", 85, 7)])).toEqual([
      "e1rm",
    ]);
  });

  it("counts repetition records for bodyweight work only", () => {
    const pullUps = [set("2026-01-05", null, 8)];
    expect(detectRecords(pullUps, [set("2026-01-12", null, 10)])).toEqual([
      "reps",
    ]);
    expect(detectRecords(previous, [set("2026-01-19", 30, 20)])).toEqual([]);
  });
});
