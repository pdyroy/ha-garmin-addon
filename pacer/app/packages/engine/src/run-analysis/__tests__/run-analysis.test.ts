import { describe, expect, it } from "vitest";

import type { RunSample } from "../index";
import { analyzeRun, bestEfforts, gradeFactor, trackFromLaps } from "../index";

/** A 1 Hz stream built from stretches of constant speed, heart rate and slope. */
function stream(
  parts: { seconds: number; speed: number; hr?: number; grade?: number }[],
): RunSample[] {
  const samples: RunSample[] = [{ t: 0, d: 0, hr: parts[0]?.hr, alt: 100 }];
  for (const part of parts) {
    for (let i = 0; i < part.seconds; i += 1) {
      const prev = samples[samples.length - 1]!;
      samples.push({
        t: prev.t + 1,
        d: prev.d + part.speed,
        hr: part.hr,
        alt: prev.alt! + part.speed * (part.grade ?? 0),
      });
    }
  }
  return samples;
}

describe("gradeFactor", () => {
  it("is 1 on the flat, above 1 uphill, below 1 on a gentle descent", () => {
    expect(gradeFactor(0)).toBeCloseTo(1, 6);
    expect(gradeFactor(0.1)).toBeGreaterThan(1.5);
    expect(gradeFactor(-0.05)).toBeLessThan(1);
  });
});

describe("analyzeRun", () => {
  it("cuts kilometre splits out of the stream", () => {
    // 4 m/s for 1000 s = 4 km at 4:10/km.
    const result = analyzeRun(stream([{ seconds: 1000, speed: 4, hr: 150 }]))!;
    expect(result.splits).toHaveLength(4);
    expect(result.splits[0]!.paceSecPerKm).toBeCloseTo(250, 1);
    expect(result.splits[0]!.avgHr).toBeCloseTo(150, 5);
    expect(result.distanceM).toBeCloseTo(4000, 3);
  });

  it("drops pauses from the moving time", () => {
    const result = analyzeRun(
      stream([
        { seconds: 500, speed: 4 },
        { seconds: 120, speed: 0 },
        { seconds: 500, speed: 4 },
      ]),
    )!;
    expect(result.movingSeconds).toBe(1000);
    expect(result.paceSecPerKm).toBeCloseTo(250, 1);
  });

  it("reports decoupling when heart rate rises at constant pace", () => {
    const result = analyzeRun(
      stream([
        { seconds: 900, speed: 3.5, hr: 140 },
        { seconds: 900, speed: 3.5, hr: 154 },
      ]),
    )!;
    expect(result.hrDriftBpm).toBeCloseTo(14, 1);
    // EF fell by 1 − 140/154.
    expect(result.decouplingPct).toBeCloseTo((1 - 140 / 154) * 100, 1);
    expect(result.splitPct).toBeCloseTo(0, 3);
  });

  it("withholds decoupling on a run too short to show drift", () => {
    const result = analyzeRun(stream([{ seconds: 600, speed: 3.5, hr: 150 }]))!;
    expect(result.decouplingPct).toBeNull();
  });

  it("makes a climb cost more than its pace shows", () => {
    const result = analyzeRun(
      stream([{ seconds: 600, speed: 3, hr: 150, grade: 0.08 }]),
    )!;
    expect(result.gapSecPerKm!).toBeLessThan(result.paceSecPerKm * 0.8);
    expect(result.elevGainM!).toBeGreaterThan(130);
  });

  it("marks a faster second half as a negative split", () => {
    const result = analyzeRun(
      stream([
        { seconds: 600, speed: 3 },
        { seconds: 600, speed: 3.6 },
      ]),
    )!;
    expect(result.splitPct!).toBeLessThan(-10);
  });

  it("returns null for a stream with nothing in it", () => {
    expect(analyzeRun(stream([{ seconds: 30, speed: 3 }]))).toBeNull();
  });
});

describe("bestEfforts", () => {
  it("finds the fast kilometre in the middle of a run", () => {
    const result = analyzeRun(
      stream([
        { seconds: 400, speed: 3 },
        { seconds: 200, speed: 5 },
        { seconds: 400, speed: 3 },
      ]),
    )!;
    const km = result.bestEfforts.find((e) => e.distanceM === 1000)!;
    expect(km.seconds).toBeCloseTo(200, 0);
    expect(result.bestEfforts.some((e) => e.distanceM === 5000)).toBe(false);
  });

  it("counts a standing recovery inside the window", () => {
    // 3 x 1 km in 4:00 with two minutes standing in between: the fastest
    // 3 km took 16 minutes on the clock, not the 12 spent moving.
    const rep = { seconds: 240, speed: 1000 / 240 };
    const pause = { seconds: 120, speed: 0 };
    const result = analyzeRun(stream([rep, pause, rep, pause, rep]))!;
    const effort = (m: number) =>
      result.bestEfforts.find((e) => e.distanceM === m)!.seconds;
    expect(effort(1000)).toBeCloseTo(240, 0);
    expect(effort(3000)).toBeCloseTo(960, 0);
    // Pace and splits still leave the pauses out.
    expect(result.movingSeconds).toBeCloseTo(720, 0);
  });

  it("works on lap boundaries, interpolating inside a lap", () => {
    const track = trackFromLaps([
      { distanceMeters: 1000, durationSeconds: 300 },
      { distanceMeters: 1000, durationSeconds: 240 },
      { distanceMeters: 1000, durationSeconds: 300 },
    ]);
    const [km] = bestEfforts(track, [1000]);
    expect(km!.seconds).toBeCloseTo(240, 5);
    const [mile] = bestEfforts(track, [1609.34]);
    expect(mile!.seconds).toBeCloseTo(240 + 609.34 * 0.3, 2);
  });
});
