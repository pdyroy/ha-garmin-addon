/**
 * POPULATION REFERENCE — a measured value as a percentile of its age group
 *
 * Each table below is a published distribution by age band and sex, typed in
 * as printed. `comparePopulation` places a value in it: the share of the
 * reference group of the athlete's age and sex with a lower value, and the
 * middle half of that group to draw the value against.
 *
 * Three rules keep this honest:
 *   - A table is used for the quantity it measured. Every source is noted
 *     with who was measured and how, because that — not the arithmetic — is
 *     what limits the comparison.
 *   - Nothing is read beyond what a table prints. A value outside its lowest
 *     or highest percentile is reported as that percentile "or beyond".
 *   - A percentile is a position, not a verdict. Whether high or low is good
 *     depends on the metric and is not decided here.
 */

export type PopulationMetric = "vo2max" | "restingHr" | "hrv" | "sleep";

type Method = "male" | "female" | "pooled";

export interface ReferenceTable {
  /** The percentiles the columns hold, ascending. */
  percentiles: readonly number[];
  /** The age each row is placed at — the middle of its age band. */
  ages: readonly number[];
  /** The ages the source covers. Outside it the nearest edge is used. */
  ageRange: readonly [number, number];
  /**
   * False where the source gives one distribution for all its ages, or for
   * both sexes: the comparison is then with that whole group, not with the
   * athlete's own age or sex.
   */
  byAge: boolean;
  bySex: boolean;
  male: readonly (readonly number[])[];
  female: readonly (readonly number[])[];
}

const DECADE_MIDPOINTS = [25, 35, 45, 55, 65, 75] as const;

/**
 * VO2max, mL·kg⁻¹·min⁻¹.
 *
 * Ref: Kaminsky LA, Arena R, Myers J. Reference standards for
 *      cardiorespiratory fitness measured with cardiopulmonary exercise
 *      testing: data from the Fitness Registry and the Importance of Exercise
 *      National Database. Mayo Clin Proc. 2015;90(11):1515-1523.
 *      doi:10.1016/j.mayocp.2015.07.026 — Table 3.
 *   → FRIEND: 7783 maximal treadmill tests (RER ≥ 1.0) with directly measured
 *     VO2max, 4611 men and 3172 women aged 20-79 without cardiovascular
 *     disease, from eight US laboratories. The table ACSM's Guidelines
 *     (11th ed., 2021) reprint.
 *   → Limits: people who were sent for or volunteered for a treadmill test —
 *     close to, but not, the general population. A watch estimates VO2max
 *     where the registry measured it.
 */
export const VO2MAX_FRIEND: ReferenceTable = {
  percentiles: [5, 10, 25, 50, 75, 90, 95],
  ages: DECADE_MIDPOINTS,
  ageRange: [20, 79],
  byAge: true,
  bySex: true,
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

/**
 * Overnight HRV, RMSSD in ms.
 *
 * Ref: Grosicki GJ, Carter JR, Laursen PB, et al. Heart rate variability
 *      coefficient of variation during sleep as a digital biomarker that
 *      reflects behavior and varies by age and sex. Am J Physiol Heart Circ
 *      Physiol. 2026;330(1):H187-H199. doi:10.1152/ajpheart.00738.2025 —
 *      Supplemental Table S1 (doi:10.5281/zenodo.17704472).
 *   → 21,604 WHOOP users aged 20-79 (10,401 women, 11,203 men), wrist PPG
 *     during sleep. Each person's value is a seven-day rolling average of
 *     nightly RMSSD, averaged over 13 weeks — so compare a multi-week
 *     average, never one night. Garmin's `weeklyAvg` is the same construct.
 *   → Limits: subscribers to a recovery wearable with 91 unbroken days of
 *     data, so fitter than the general population. WHOOP weights slow-wave
 *     sleep, Garmin averages the whole night. Only the 10th to 90th
 *     percentile is printed. The 70-79 band is small (401 women, 1203 men)
 *     and sits above the 60-69 band — typed in as published, not smoothed.
 */
export const HRV_WHOOP: ReferenceTable = {
  percentiles: [10, 20, 30, 40, 50, 60, 70, 80, 90],
  ages: DECADE_MIDPOINTS,
  ageRange: [20, 79],
  byAge: true,
  bySex: true,
  male: [
    [40.6, 49.0, 55.1, 61.1, 68.9, 76.3, 84.0, 94.3, 109.4],
    [32.1, 38.0, 43.3, 48.9, 53.9, 59.9, 66.9, 75.4, 90.8],
    [25.5, 30.4, 33.8, 37.4, 41.4, 46.5, 51.5, 57.7, 70.5],
    [22.7, 26.4, 29.6, 32.0, 35.1, 38.6, 42.9, 48.3, 58.2],
    [22.2, 25.2, 28.2, 30.9, 33.7, 37.0, 41.0, 47.9, 61.8],
    [23.3, 27.3, 30.4, 34.3, 38.6, 43.5, 50.1, 60.5, 85.1],
  ],
  female: [
    [37.0, 43.3, 50.1, 57.4, 65.0, 73.5, 82.7, 93.8, 112.7],
    [30.1, 35.6, 40.3, 45.4, 50.1, 56.3, 63.9, 72.9, 89.1],
    [25.4, 29.7, 33.2, 36.9, 40.1, 45.0, 50.8, 58.0, 71.4],
    [24.2, 27.6, 30.3, 33.5, 36.6, 39.9, 43.8, 49.8, 59.7],
    [22.9, 26.3, 29.0, 31.7, 34.7, 37.8, 41.5, 47.2, 56.7],
    [23.2, 27.2, 29.7, 32.5, 35.2, 38.6, 42.4, 52.5, 67.6],
  ],
};

/**
 * Percentiles of a normal distribution, for sources that print a mean and a
 * standard deviation instead of percentiles. The assumption is the price of
 * using them; it is named wherever such a table is defined.
 */
const NORMAL_PERCENTILES = [5, 10, 25, 50, 75, 90, 95] as const;
const NORMAL_Z = [-1.645, -1.282, -0.674, 0, 0.674, 1.282, 1.645] as const;
const normalRow = (mean: number, sd: number) =>
  NORMAL_Z.map((z) => mean + z * sd);

/**
 * Resting heart rate as a wearable reports it, bpm.
 *
 * Ref: Gonzales TI, Jeon JY, Lindsay T, et al. Resting heart rate is a
 *      population-level biomarker of cardiorespiratory fitness: The Fenland
 *      Study. PLoS One. 2023;18(5):e0285272.
 *      doi:10.1371/journal.pone.0285272 — Table 1, "Sleeping (bpm)", Total.
 *   → 10,865 adults (5722 women, 5143 men) born 1950-1975, drawn from
 *     general-practice lists in Cambridgeshire, without beta-blockers. Chest
 *     ECG worn for six days and nights; the value is the thirtieth-lowest
 *     minute of each 24 hours, averaged over the days. That is the construct
 *     of Garmin's resting heart rate (lowest 30-minute average of the day),
 *     and about 9 bpm below the same people's seated clinic pulse — which is
 *     why a clinic reference such as NHANES is not used here.
 *   → Limits: mean and SD only, so the percentiles assume a normal
 *     distribution. Not split by age: the cohort was about 29 to 65, and the
 *     comparison is with that whole range. A 27 % response rate.
 */
const FENLAND_AGES = [29, 65] as const;
const FENLAND_MEN = normalRow(55.2, 6.7);
const FENLAND_WOMEN = normalRow(58.4, 6.6);
export const RESTING_HR_FENLAND: ReferenceTable = {
  percentiles: NORMAL_PERCENTILES,
  ages: FENLAND_AGES,
  ageRange: FENLAND_AGES,
  byAge: false,
  bySex: true,
  male: [FENLAND_MEN, FENLAND_MEN],
  female: [FENLAND_WOMEN, FENLAND_WOMEN],
};

/**
 * Habitual sleep duration, hours asleep per night.
 *
 * Ref: Scott H, Lechat B, Sansom K, et al. Variations in sleep duration and
 *      timing: weekday and seasonal variations in sleep are common in an
 *      analysis of 73 million nights from an objective sleep tracker. Sleep.
 *      2025;48(9):zsaf099. doi:10.1093/sleep/zsaf099 — Table 1, "Habitual
 *      sleep duration category", Overall.
 *   → 116,879 users of an under-mattress sensor (Withings Sleep Analyzer) in
 *     41 countries, each with at least 28 nights; a person's value is their
 *     mean over a median of 585 nights. The source prints the share of
 *     people per hour of sleep (<6 h 11.7 %, 6-7 h 32.7 %, 7-8 h 41.4 %,
 *     8-9 h 12.0 %, >9 h 2.2 %); the row below is those shares added up, so
 *     6 h is the 11.7th percentile and 9 h the 97.8th. Within an hour the
 *     percentile is read off a straight line.
 *   → Why this one: what a device calls "sleep" differs by more than an
 *     hour between algorithms on the same people, so the level of the
 *     reference matters more than its size. This sensor reads about 30
 *     minutes longer than polysomnography (the paper's own statement) and a
 *     Garmin watch about 38 minutes (Schyvens et al., Sleep Adv.
 *     2025;6(2):zpaf021) — the same direction and size. Research
 *     accelerometer cohorts sit up to an hour away on either side.
 *   → Limits: the coarsest table here. Not split by age or sex (77 % men,
 *     mean age 49); buyers of a sleep sensor, not the general population.
 *     Read it as a rough position, to the nearest ten or so.
 */
const WITHINGS_AGES = [18, 90] as const;
const WITHINGS_HOURS = [6, 7, 8, 9] as const;
export const SLEEP_WITHINGS: ReferenceTable = {
  percentiles: [11.7, 44.4, 85.8, 97.8],
  ages: WITHINGS_AGES,
  ageRange: WITHINGS_AGES,
  byAge: false,
  bySex: false,
  male: [WITHINGS_HOURS, WITHINGS_HOURS],
  female: [WITHINGS_HOURS, WITHINGS_HOURS],
};

const TABLES: Record<PopulationMetric, ReferenceTable> = {
  vo2max: VO2MAX_FRIEND,
  restingHr: RESTING_HR_FENLAND,
  hrv: HRV_WHOOP,
  sleep: SLEEP_WITHINGS,
};

/**
 * A table's row at an exact age: a straight line between the two nearest
 * band midpoints, so a birthday does not move the athlete from one printed
 * row to the next. The outer segments run on to the edges of the source's
 * age range. Unspecified sex takes the mean of both rows.
 */
export function referenceRow(
  table: ReferenceTable,
  method: Method,
  age: number,
): number[] {
  const a = Math.min(table.ageRange[1], Math.max(table.ageRange[0], age));
  let i = 0;
  while (i < table.ages.length - 2 && a >= table.ages[i + 1]!) i++;
  const from = table.ages[i]!;
  const t = (a - from) / (table.ages[i + 1]! - from);
  return table.percentiles.map((_, k) => {
    const at = (band: number) =>
      method === "pooled"
        ? (table.male[band]![k]! + table.female[band]![k]!) / 2
        : table[method][band]![k]!;
    return at(i) + (at(i + 1) - at(i)) * t;
  });
}

/** The value at a percentile inside the printed range, read off a row. */
function valueAt(table: ReferenceTable, row: number[], percentile: number) {
  const k = table.percentiles.findIndex((p) => p >= percentile);
  if (table.percentiles[k] === percentile) return row[k]!;
  const [p0, p1] = [table.percentiles[k - 1]!, table.percentiles[k]!];
  return (
    row[k - 1]! + ((row[k]! - row[k - 1]!) * (percentile - p0)) / (p1 - p0)
  );
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export interface PopulationInput {
  value: number | null | undefined;
  age: number | null | undefined;
  sex: string | null | undefined;
}

export interface PopulationComparison {
  /**
   * Share of the reference group with a lower value, as a whole number.
   * Never outside `bounds`: at either end it reads "this or beyond".
   */
  percentile: number;
  /** The lowest and highest percentile the source prints, rounded. */
  bounds: [number, number];
  /**
   * The reference at the athlete's actual age, for drawing the value:
   * `low` and `high` are the values at `bounds`. Where the source prints
   * deciles, the quartiles are read off the line between their neighbours.
   */
  reference: {
    low: number;
    p25: number;
    median: number;
    p75: number;
    high: number;
  };
  /** Outside or inside the middle half of the reference group. */
  level: "above" | "average" | "below";
  /**
   * Whether the group compared with is the athlete's own age and sex, or
   * everyone the source measured.
   */
  group: { byAge: boolean; bySex: boolean };
  /** Which rows were used. */
  method: Method;
}

/**
 * Place a value in its reference table. Returns null when the value or the
 * age is missing — there is no defensible way to guess either one.
 */
export function comparePopulation(
  metric: PopulationMetric,
  { value, age, sex }: PopulationInput,
): PopulationComparison | null {
  if (
    value == null ||
    !Number.isFinite(value) ||
    value <= 0 ||
    age == null ||
    !Number.isFinite(age) ||
    age <= 0
  ) {
    return null;
  }

  const table = TABLES[metric];
  const method =
    sex === "male" ? "male" : sex === "female" ? "female" : "pooled";
  const row = referenceRow(table, method, age);
  const { percentiles } = table;
  const bounds: [number, number] = [
    Math.round(percentiles[0]!),
    Math.round(percentiles[percentiles.length - 1]!),
  ];

  const above = row.findIndex((v) => value < v);
  const percentile =
    above === 0
      ? bounds[0]
      : above === -1
        ? bounds[1]
        : Math.round(
            percentiles[above - 1]! +
              ((percentiles[above]! - percentiles[above - 1]!) *
                (value - row[above - 1]!)) /
                (row[above]! - row[above - 1]!),
          );

  const p25 = valueAt(table, row, 25);
  const p75 = valueAt(table, row, 75);

  return {
    percentile,
    bounds,
    reference: {
      low: round1(row[0]!),
      p25: round1(p25),
      median: round1(valueAt(table, row, 50)),
      p75: round1(p75),
      high: round1(row[row.length - 1]!),
    },
    level: value > p75 ? "above" : value < p25 ? "below" : "average",
    group: { byAge: table.byAge, bySex: table.bySex },
    method: table.bySex ? method : "pooled",
  };
}
