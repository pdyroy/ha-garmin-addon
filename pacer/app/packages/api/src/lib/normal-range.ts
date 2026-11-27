/**
 * A measurement against the athlete's own normal range.
 *
 * The range is the mean ± one standard deviation of the preceding days — the
 * band roughly two thirds of ordinary days fall in. It is personal on purpose:
 * a resting pulse of 58 is unremarkable for one athlete and a warning for
 * another, and a population norm cannot tell them apart.
 *
 * Ref: Plews DJ et al. Training adaptation and heart rate variability in
 *      elite endurance athletes. Sports Med 2013;43(9):773-781 — reading a
 *      daily value against the individual's rolling normal range.
 */

/** Fewer days than this and the band says more about chance than the athlete. */
export const MIN_RANGE_DAYS = 7;

export type RangeStatus = "within" | "below" | "above";

/** What leaving the range means for this metric. */
export type RangeDirection = "higherIsBetter" | "lowerIsBetter" | "neutral";

export interface RangeFinding {
  value: number;
  /** Null while fewer than MIN_RANGE_DAYS of history exist. */
  range: { low: number; high: number; days: number } | null;
  status: RangeStatus | null;
  /**
   * "notable" once the value is outside the range on the unfavourable side
   * (either side for a neutral metric); "strong" beyond two deviations.
   */
  deviation: "none" | "notable" | "strong";
}

/**
 * `resolution` is the smallest step the measurement is reported in. The band
 * is never narrower than one step either side: a metric that barely moves
 * (SpO2 at 96 % night after night) has a deviation near zero, and without
 * the floor a single point of wobble would read as a strong deviation.
 */
export function assessAgainstRange(
  value: number,
  history: number[],
  direction: RangeDirection,
  resolution = 0,
): RangeFinding {
  if (history.length < MIN_RANGE_DAYS) {
    return { value, range: null, status: null, deviation: "none" };
  }
  const mean = history.reduce((s, v) => s + v, 0) / history.length;
  const sd = Math.max(
    resolution,
    Math.sqrt(
      history.reduce((s, v) => s + (v - mean) ** 2, 0) / history.length,
    ),
  );
  const low = mean - sd;
  const high = mean + sd;
  const status: RangeStatus =
    value < low ? "below" : value > high ? "above" : "within";

  const unfavourable =
    status !== "within" &&
    (direction === "neutral" ||
      (direction === "higherIsBetter" && status === "below") ||
      (direction === "lowerIsBetter" && status === "above"));
  const strong = sd > 0 && Math.abs(value - mean) > 2 * sd;

  return {
    value,
    range: { low, high, days: history.length },
    status,
    deviation: !unfavourable ? "none" : strong ? "strong" : "notable",
  };
}
