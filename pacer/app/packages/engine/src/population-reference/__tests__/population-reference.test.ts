import { describe, expect, it } from "vitest";

import type { PopulationMetric } from "../index";
import { comparePopulation } from "../index";

const METRICS: PopulationMetric[] = ["vo2max", "restingHr", "hrv", "sleep"];

describe("comparePopulation", () => {
  it("returns the published HRV deciles at their decade midpoints", () => {
    // Grosicki 2026, Table S1 — men 30-39 and women 50-59, typed out again.
    const men3039 = [32.1, 38.0, 43.3, 48.9, 53.9, 59.9, 66.9, 75.4, 90.8];
    const women5059 = [24.2, 27.6, 30.3, 33.5, 36.6, 39.9, 43.8, 49.8, 59.7];
    men3039.forEach((value, k) => {
      expect(
        comparePopulation("hrv", { value, age: 35, sex: "male" })?.percentile,
      ).toBe((k + 1) * 10);
    });
    women5059.forEach((value, k) => {
      expect(
        comparePopulation("hrv", { value, age: 55, sex: "female" })?.percentile,
      ).toBe((k + 1) * 10);
    });
  });

  it("reads the quartiles of a decile table off its neighbours", () => {
    const result = comparePopulation("hrv", {
      value: 53.9,
      age: 35,
      sex: "male",
    });
    expect(result?.bounds).toEqual([10, 90]);
    expect(result?.reference).toEqual({
      low: 32.1,
      // halfway between the 20th (38.0) and the 30th (43.3)
      p25: 40.7,
      median: 53.9,
      // halfway between the 70th (66.9) and the 80th (75.4)
      p75: 71.2,
      high: 90.8,
    });
    expect(result?.group).toEqual({ byAge: true, bySex: true });
  });

  it("places a resting heart rate in the Fenland distribution", () => {
    // Men: 55.2 ± 6.7 bpm.
    const mean = comparePopulation("restingHr", {
      value: 55.2,
      age: 40,
      sex: "male",
    });
    expect(mean?.percentile).toBe(50);
    expect(mean?.reference.median).toBe(55.2);
    // One standard deviation below the mean is the 16th percentile.
    expect(
      comparePopulation("restingHr", { value: 48.5, age: 40, sex: "male" })
        ?.percentile,
    ).toBeCloseTo(16, -1);
    // Women: 58.4 ± 6.6 bpm — the same pulse ranks lower.
    expect(
      comparePopulation("restingHr", { value: 55.2, age: 40, sex: "female" })
        ?.percentile,
    ).toBeLessThan(50);
  });

  it("does not pretend the Fenland cohort was split by age", () => {
    const young = comparePopulation("restingHr", {
      value: 50,
      age: 22,
      sex: "male",
    });
    const old = comparePopulation("restingHr", {
      value: 50,
      age: 70,
      sex: "male",
    });
    expect(young?.percentile).toBe(old?.percentile);
    expect(young?.group).toEqual({ byAge: false, bySex: true });
  });

  it("adds up the published shares of sleep duration", () => {
    const at = (value: number, sex = "male") =>
      comparePopulation("sleep", { value, age: 30, sex });
    // <6 h 11.7 %, 6-7 h 32.7 %, 7-8 h 41.4 %, 8-9 h 12.0 %, >9 h 2.2 %
    expect(at(6)?.percentile).toBe(12);
    expect(at(7)?.percentile).toBe(44);
    expect(at(8)?.percentile).toBe(86);
    expect(at(7.5)?.percentile).toBe(65);
    // Beyond what the source prints.
    expect(at(5)?.percentile).toBe(12);
    expect(at(10)?.percentile).toBe(98);
    expect(at(7)?.bounds).toEqual([12, 98]);
    // One distribution for everyone, so sex changes nothing and is not named.
    expect(at(7.3, "female")).toEqual(at(7.3, "male"));
    expect(at(7)?.method).toBe("pooled");
    expect(at(7)?.group).toEqual({ byAge: false, bySex: false });
  });

  it("keeps every reference in order at every age", () => {
    for (const metric of METRICS) {
      for (const sex of ["male", "female", "other"]) {
        for (let age = 16; age <= 95; age++) {
          const ref = comparePopulation(metric, {
            value: 1,
            age,
            sex,
          })!.reference;
          const label = `${metric} ${sex} ${age}`;
          expect(ref.low, label).toBeLessThan(ref.p25);
          expect(ref.p25, label).toBeLessThan(ref.median);
          expect(ref.median, label).toBeLessThan(ref.p75);
          expect(ref.p75, label).toBeLessThan(ref.high);
        }
      }
    }
  });

  it("stays within the percentiles the source prints", () => {
    for (const metric of METRICS) {
      const low = comparePopulation(metric, {
        value: 0.1,
        age: 40,
        sex: "male",
      });
      const high = comparePopulation(metric, {
        value: 999,
        age: 40,
        sex: "male",
      });
      expect(low?.percentile).toBe(low?.bounds[0]);
      expect(low?.level).toBe("below");
      expect(high?.percentile).toBe(high?.bounds[1]);
      expect(high?.level).toBe("above");
    }
  });

  it("returns null instead of guessing missing inputs", () => {
    expect(
      comparePopulation("hrv", { value: null, age: 40, sex: "male" }),
    ).toBeNull();
    expect(
      comparePopulation("hrv", { value: 50, age: null, sex: "male" }),
    ).toBeNull();
    expect(
      comparePopulation("hrv", { value: 0, age: 40, sex: "male" }),
    ).toBeNull();
    expect(
      comparePopulation("hrv", { value: NaN, age: 40, sex: "male" }),
    ).toBeNull();
  });
});
