/**
 * FITNESS AGE — VO2max expressed as an age
 *
 * The age at which the reference median VO2max equals this athlete's: a
 * 45-year-old man with a VO2max of 48 has the aerobic capacity of a median
 * 25-year-old. It is read from the same table as the VO2max percentile
 * (FRIEND, see ../population-reference), so the 50th percentile is by
 * construction a fitness age equal to the athlete's own.
 *
 * HONESTY NOTE: this is a re-expression of VO2max, not a biomarker of
 * biological age. It says nothing about anything VO2max does not already
 * say. Commercial "biological age" scores fold in sleep, lifestyle and
 * bloodwork; this one deliberately does not, because those weightings are
 * unpublished and cannot be checked. Treat the trend as the signal.
 */

import type { PopulationComparison } from "../population-reference";
import {
  comparePopulation,
  referenceRow,
  VO2MAX_FRIEND,
} from "../population-reference";

const MEDIAN = VO2MAX_FRIEND.percentiles.indexOf(50);
const [MIN_REFERENCE_AGE, MAX_REFERENCE_AGE] = VO2MAX_FRIEND.ageRange;

export interface FitnessAgeInput {
  /** Measured or estimated VO2max in mL·kg⁻¹·min⁻¹. */
  vo2max: number | null | undefined;
  age: number | null | undefined;
  sex: string | null | undefined;
}

/**
 * The VO2max percentile, its reference and the verdict, plus the age. Every
 * surface that rates a VO2max reads this, so none can contradict another.
 */
export interface FitnessAgeResult extends PopulationComparison {
  /** Age at which the reference median VO2max equals this athlete's. */
  fitnessAge: number;
  /** fitnessAge - age. Negative is better: fitter than same-age peers. */
  deltaYears: number;
  /** True when the VO2max lies beyond the median of the youngest or oldest age in the registry. */
  clamped: boolean;
}

/**
 * Compute fitness age and percentile from VO2max. Returns null when VO2max
 * or age is missing — there is no defensible way to guess either one.
 */
export function computeFitnessAge({
  vo2max,
  age,
  sex,
}: FitnessAgeInput): FitnessAgeResult | null {
  const comparison = comparePopulation("vo2max", { value: vo2max, age, sex });
  if (!comparison || vo2max == null || age == null) return null;

  const medianAt = (a: number) =>
    referenceRow(VO2MAX_FRIEND, comparison.method, a)[MEDIAN]!;

  // The median falls with every year, so the closest year is the answer.
  // Scanning whole years keeps this identical to the Python twin in
  // ha-notify.py, with no rounding rule to disagree on.
  let fitnessAge = MIN_REFERENCE_AGE;
  for (let a = MIN_REFERENCE_AGE + 1; a <= MAX_REFERENCE_AGE; a++) {
    if (
      Math.abs(medianAt(a) - vo2max) < Math.abs(medianAt(fitnessAge) - vo2max)
    ) {
      fitnessAge = a;
    }
  }

  return {
    ...comparison,
    fitnessAge,
    deltaYears: Math.round(fitnessAge - age),
    clamped:
      vo2max > medianAt(MIN_REFERENCE_AGE) ||
      vo2max < medianAt(MAX_REFERENCE_AGE),
  };
}
