import { describe, expect, it } from "vitest";

import { computeFitnessAge } from "../index";

// Kaminsky 2015 (FRIEND), Table 3: 5th, 10th, 25th, 50th, 75th, 90th and
// 95th percentile per decade. Typed out a second time on purpose — the test
// is the check on the table in the module.
const PERCENTILES = [5, 10, 25, 50, 75, 90, 95];
const TABLE_3: Record<string, number[][]> = {
  male: [
    [29.0, 32.1, 40.1, 48.0, 55.2, 61.8, 66.3],
    [27.2, 30.2, 35.9, 42.4, 49.2, 56.5, 59.8],
    [24.2, 26.8, 31.9, 37.8, 45.0, 52.1, 55.6],
    [20.9, 22.8, 27.1, 32.6, 39.7, 45.6, 50.7],
    [17.4, 19.8, 23.7, 28.2, 34.5, 40.3, 43.0],
    [16.3, 17.1, 20.4, 24.4, 30.4, 36.6, 39.7],
  ],
  female: [
    [21.7, 23.9, 30.5, 37.6, 44.7, 51.3, 56.0],
    [19.0, 20.9, 25.3, 30.2, 36.1, 41.4, 45.8],
    [17.0, 18.8, 22.1, 26.7, 32.4, 38.4, 41.7],
    [16.0, 17.3, 19.9, 23.4, 27.6, 32.0, 35.9],
    [13.4, 14.6, 17.2, 20.0, 23.8, 27.0, 29.4],
    [13.1, 13.6, 15.6, 18.3, 20.8, 23.1, 24.1],
  ],
};

describe("computeFitnessAge", () => {
  it("returns every published percentile at its decade midpoint", () => {
    for (const [sex, rows] of Object.entries(TABLE_3)) {
      rows.forEach((row, decade) => {
        const age = 25 + decade * 10;
        row.forEach((vo2max, k) => {
          const result = computeFitnessAge({ vo2max, age, sex });
          expect(result?.percentile, `${sex} ${age} p${PERCENTILES[k]}`).toBe(
            PERCENTILES[k],
          );
        });
      });
    }
  });

  it("gives the median athlete their own age", () => {
    for (const [sex, rows] of Object.entries(TABLE_3)) {
      rows.forEach((row, decade) => {
        const age = 25 + decade * 10;
        const result = computeFitnessAge({ vo2max: row[3], age, sex });
        expect(result?.fitnessAge).toBe(age);
        expect(result?.deltaYears).toBe(0);
        expect(result?.level).toBe("average");
        expect(result?.reference.median).toBe(row[3]);
        expect(result?.clamped).toBe(false);
      });
    }
  });

  it("rates the VO2max and the age from the same rows", () => {
    // The case that once showed "Sehr gut" next to "23 Jahre älter": a
    // 30-year-old sits halfway between the 20-29 and the 30-39 row.
    const result = computeFitnessAge({ vo2max: 43.5, age: 30, sex: "male" });
    expect(result?.reference).toEqual({
      low: 28.1,
      p25: 38,
      median: 45.2,
      p75: 52.2,
      high: 63.1,
    });
    expect(result?.bounds).toEqual([5, 95]);
    expect(result?.percentile).toBe(44);
    expect(result?.fitnessAge).toBe(33);
    expect(result?.deltaYears).toBe(3);
    expect(result?.level).toBe("average");
  });

  it("puts the verdict at the quartiles", () => {
    const at = (vo2max: number) =>
      computeFitnessAge({ vo2max, age: 35, sex: "male" })?.level;
    expect(at(35.8)).toBe("below");
    expect(at(35.9)).toBe("average");
    expect(at(49.2)).toBe("average");
    expect(at(49.3)).toBe("above");
  });

  it("makes a fitter athlete younger", () => {
    const average = computeFitnessAge({ vo2max: 32.6, age: 55, sex: "male" });
    const fitter = computeFitnessAge({ vo2max: 42.6, age: 55, sex: "male" });
    expect(average?.fitnessAge).toBe(55);
    // 42.6 is a hair above the 30-39 median of 42.4.
    expect(fitter?.fitnessAge).toBe(35);
    expect(fitter?.deltaYears).toBe(-20);
    expect(fitter?.percentile).toBeGreaterThan(75);
    expect(fitter?.level).toBe("above");
  });

  it("uses the women's rows, which sit lower than the men's", () => {
    const woman = computeFitnessAge({ vo2max: 35, age: 40, sex: "female" });
    const man = computeFitnessAge({ vo2max: 35, age: 40, sex: "male" });
    expect(woman?.method).toBe("female");
    expect(woman?.fitnessAge).toBeLessThan(man?.fitnessAge ?? 0);
    expect(woman?.percentile).toBeGreaterThan(man?.percentile ?? 100);
  });

  it("falls back to the mean of both sexes for unknown or other sex", () => {
    const pooled = computeFitnessAge({ vo2max: 40, age: 35, sex: "other" });
    expect(pooled?.method).toBe("pooled");
    // (42.4 + 30.2) / 2
    expect(pooled?.reference.median).toBe(36.3);
    expect(computeFitnessAge({ vo2max: 40, age: 35, sex: null })?.method).toBe(
      "pooled",
    );
  });

  it("stops at the edges of the registry and says so", () => {
    const elite = computeFitnessAge({ vo2max: 80, age: 40, sex: "male" });
    expect(elite?.fitnessAge).toBe(20);
    expect(elite?.clamped).toBe(true);
    expect(elite?.percentile).toBe(95);
    expect(elite?.level).toBe("above");

    const frail = computeFitnessAge({ vo2max: 10, age: 40, sex: "male" });
    expect(frail?.fitnessAge).toBe(79);
    expect(frail?.clamped).toBe(true);
    expect(frail?.percentile).toBe(5);

    // Older than the registry: compared with its oldest age, not extrapolated.
    expect(
      computeFitnessAge({ vo2max: 22.9, age: 90, sex: "male" })?.reference,
    ).toEqual(
      computeFitnessAge({ vo2max: 22.9, age: 79, sex: "male" })?.reference,
    );
  });

  it("keeps the percentiles in order out to the edges of the registry", () => {
    for (const sex of ["male", "female", "other"]) {
      for (let age = 20; age <= 79; age++) {
        const ref = computeFitnessAge({ vo2max: 30, age, sex })!.reference;
        expect(ref.low).toBeLessThan(ref.p25);
        expect(ref.p25).toBeLessThan(ref.median);
        expect(ref.median).toBeLessThan(ref.p75);
        expect(ref.p75).toBeLessThan(ref.high);
      }
    }
  });

  it("returns null instead of guessing missing inputs", () => {
    expect(
      computeFitnessAge({ vo2max: null, age: 40, sex: "male" }),
    ).toBeNull();
    expect(
      computeFitnessAge({ vo2max: 45, age: null, sex: "male" }),
    ).toBeNull();
    expect(computeFitnessAge({ vo2max: 0, age: 40, sex: "male" })).toBeNull();
    expect(computeFitnessAge({ vo2max: NaN, age: 40, sex: "male" })).toBeNull();
  });
});
