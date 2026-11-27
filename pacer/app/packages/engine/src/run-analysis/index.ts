/**
 * RUN ANALYSIS
 *
 * What one run says beyond its averages, computed from the recorded stream:
 *
 *   splits        — every kilometre: pace, grade-adjusted pace, heart rate,
 *                   cadence, climb. Derived from the stream, so they exist
 *                   even when the watch recorded no laps.
 *   decoupling    — how far pace-per-heartbeat fell from the first half to
 *                   the second (Pa:Hr). Under ~5 % on a steady run means the
 *                   aerobic base carried the duration.
 *   pacing        — second half against the first, and how even the
 *                   kilometres were.
 *   best efforts  — the fastest 400 m … marathon anywhere inside the run.
 *
 * Pauses are removed first: a stream row slower than MIN_MOVING_SPEED is a
 * traffic light, not a split.
 *
 * Grade adjustment uses Minetti's energy cost of running on a slope, relative
 * to level ground, so a hilly kilometre is compared at the effort it cost.
 *
 * Ref: Minetti AE et al. Energy cost of walking and running at extreme
 *      uphill and downhill slopes. J Appl Physiol 2002;93(3):1039-1046.
 * Ref: Friel J. The Triathlete's Training Bible, 4th ed. VeloPress, 2016 —
 *      aerobic decoupling and the 5 % guideline.
 */

/** Below this a stream row counts as standing still (m/s). */
export const MIN_MOVING_SPEED = 0.5;

/** Distance the slope is measured over; GPS altitude is too noisy per row. */
const GRADE_WINDOW_M = 40;

/** Altitude change that has to accumulate before it counts as climb. */
const CLIMB_HYSTERESIS_M = 2;

export const BEST_EFFORT_DISTANCES = [
  400, 1000, 1609.34, 3000, 5000, 10000, 21097.5, 42195,
] as const;

export interface RunSample {
  /** Seconds since the start. */
  t: number;
  /** Cumulative distance in metres. */
  d: number;
  hr?: number | null;
  /** Altitude in metres. */
  alt?: number | null;
  /** Steps per minute. */
  cad?: number | null;
}

export interface RunSplit {
  /** 1-based kilometre number. */
  index: number;
  /** 1000 for a full kilometre, less for the remainder. */
  distanceM: number;
  seconds: number;
  paceSecPerKm: number;
  /** Null when the stream carries no altitude. */
  gapSecPerKm: number | null;
  avgHr: number | null;
  cadence: number | null;
  elevGainM: number;
  elevLossM: number;
}

export interface BestEffort {
  distanceM: number;
  seconds: number;
}

export interface RunAnalysis {
  distanceM: number;
  movingSeconds: number;
  paceSecPerKm: number;
  gapSecPerKm: number | null;
  elevGainM: number | null;
  splits: RunSplit[];
  /** Second half against the first by pace; negative = faster second half. */
  splitPct: number | null;
  /** Coefficient of variation of the full-kilometre paces, in percent. */
  paceVariabilityPct: number | null;
  /** Pa:Hr decoupling in percent; positive = efficiency dropped. */
  decouplingPct: number | null;
  /** Mean heart rate of the second half minus the first, in bpm. */
  hrDriftBpm: number | null;
  bestEfforts: BestEffort[];
}

/** Energy cost of running at a slope relative to level ground. */
export function gradeFactor(grade: number): number {
  const g = Math.max(-0.35, Math.min(0.35, grade));
  const cost =
    155.4 * g ** 5 -
    30.4 * g ** 4 -
    43.3 * g ** 3 +
    46.3 * g ** 2 +
    19.5 * g +
    3.6;
  return cost / 3.6;
}

/** One stretch of movement between two stream rows. */
interface Segment {
  dt: number;
  dd: number;
  /** Level-ground equivalent of `dd`. */
  eq: number;
  hr: number | null;
  cad: number | null;
  up: number;
  down: number;
}

function toSegments(samples: RunSample[]): {
  segments: Segment[];
  hasAlt: boolean;
} {
  const segments: Segment[] = [];
  const hasAlt =
    samples.filter((s) => s.alt != null).length > samples.length / 2;
  let anchor = 0;
  let climbRef: number | null = null;

  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const dt = b.t - a.t;
    const dd = b.d - a.d;

    let up = 0;
    let down = 0;
    if (hasAlt && b.alt != null) {
      climbRef ??= b.alt;
      const delta = b.alt - climbRef;
      if (Math.abs(delta) >= CLIMB_HYSTERESIS_M) {
        if (delta > 0) up = delta;
        else down = -delta;
        climbRef = b.alt;
      }
    }

    if (dt <= 0 || dd < 0 || dd / dt < MIN_MOVING_SPEED) continue;

    let grade = 0;
    if (hasAlt && b.alt != null) {
      while (anchor < i - 1 && b.d - samples[anchor + 1]!.d >= GRADE_WINDOW_M) {
        anchor += 1;
      }
      const from = samples[anchor]!;
      const span = b.d - from.d;
      if (from.alt != null && span >= GRADE_WINDOW_M / 2) {
        grade = (b.alt - from.alt) / span;
      }
    }

    segments.push({
      dt,
      dd,
      eq: dd * gradeFactor(grade),
      hr: b.hr ?? a.hr ?? null,
      cad: b.cad ?? null,
      up,
      down,
    });
  }
  return { segments, hasAlt };
}

/** Time-weighted mean of the segments that carry the value. */
function weightedMean(
  parts: { value: number | null; weight: number }[],
): number | null {
  let sum = 0;
  let weight = 0;
  for (const p of parts) {
    if (p.value == null) continue;
    sum += p.value * p.weight;
    weight += p.weight;
  }
  return weight > 0 ? sum / weight : null;
}

function buildSplits(segments: Segment[], hasAlt: boolean): RunSplit[] {
  const splits: RunSplit[] = [];
  let acc = { dt: 0, dd: 0, eq: 0, up: 0, down: 0 };
  let hr: { value: number | null; weight: number }[] = [];
  let cad: { value: number | null; weight: number }[] = [];

  const close = () => {
    if (acc.dd < 1) return;
    splits.push({
      index: splits.length + 1,
      distanceM: Math.round(acc.dd),
      seconds: acc.dt,
      paceSecPerKm: (acc.dt / acc.dd) * 1000,
      gapSecPerKm: hasAlt && acc.eq > 0 ? (acc.dt / acc.eq) * 1000 : null,
      avgHr: weightedMean(hr),
      cadence: weightedMean(cad),
      elevGainM: acc.up,
      elevLossM: acc.down,
    });
    acc = { dt: 0, dd: 0, eq: 0, up: 0, down: 0 };
    hr = [];
    cad = [];
  };

  for (const seg of segments) {
    let rest = 1;
    // A segment that crosses a kilometre mark is shared between both splits.
    while (rest > 0) {
      const room = 1000 - acc.dd;
      const part = Math.min(rest, room / seg.dd);
      acc.dt += seg.dt * part;
      acc.dd += seg.dd * part;
      acc.eq += seg.eq * part;
      acc.up += seg.up * part;
      acc.down += seg.down * part;
      hr.push({ value: seg.hr, weight: seg.dt * part });
      cad.push({ value: seg.cad, weight: seg.dt * part });
      rest -= part;
      if (acc.dd >= 1000 - 1e-6) close();
      else break;
    }
  }
  // A remainder shorter than 100 m is rounding, not a split.
  if (acc.dd >= 100) close();
  return splits;
}

/**
 * Fastest time over each distance anywhere along a cumulative
 * (seconds, metres) track. Works on a full stream and on lap boundaries
 * alike — coarser points only make the answer coarser, never wrong in the
 * flattering direction, because time inside a lap is interpolated linearly.
 */
export function bestEfforts(
  track: { t: number; d: number }[],
  distances: readonly number[] = BEST_EFFORT_DISTANCES,
): BestEffort[] {
  if (track.length < 2) return [];
  const total = track[track.length - 1]!.d - track[0]!.d;

  /** Seconds at a cumulative distance, by binary search and interpolation. */
  const timeAt = (d: number): number => {
    let lo = 0;
    let hi = track.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (track[mid]!.d <= d) lo = mid;
      else hi = mid;
    }
    const a = track[lo]!;
    const b = track[hi]!;
    return b.d === a.d ? a.t : a.t + ((d - a.d) / (b.d - a.d)) * (b.t - a.t);
  };

  const first = track[0]!.d;
  const last = track[track.length - 1]!.d;
  const efforts: BestEffort[] = [];
  for (const distance of distances) {
    if (distance > total + 1e-6) continue;
    let best = Infinity;
    for (const p of track) {
      // Windows that start at this point, and windows that end at it.
      if (p.d + distance <= last + 1e-6) {
        best = Math.min(best, timeAt(p.d + distance) - p.t);
      }
      if (p.d - distance >= first - 1e-6) {
        best = Math.min(best, p.t - timeAt(p.d - distance));
      }
    }
    if (Number.isFinite(best) && best > 0) {
      efforts.push({ distanceM: distance, seconds: best });
    }
  }
  return efforts;
}

/** Cumulative track from laps, for best efforts across runs without streams. */
export function trackFromLaps(
  laps: { distanceMeters: number; durationSeconds: number }[],
): { t: number; d: number }[] {
  const track = [{ t: 0, d: 0 }];
  for (const lap of laps) {
    if (!(lap.distanceMeters > 0) || !(lap.durationSeconds > 0)) continue;
    const prev = track[track.length - 1]!;
    track.push({
      t: prev.t + lap.durationSeconds,
      d: prev.d + lap.distanceMeters,
    });
  }
  return track;
}

/** Null when the stream is too short to say anything (under 400 m moving). */
export function analyzeRun(samples: RunSample[]): RunAnalysis | null {
  const { segments, hasAlt } = toSegments(samples);
  const distanceM = segments.reduce((s, x) => s + x.dd, 0);
  const movingSeconds = segments.reduce((s, x) => s + x.dt, 0);
  if (distanceM < 400 || movingSeconds <= 0) return null;

  const eqTotal = segments.reduce((s, x) => s + x.eq, 0);
  const splits = buildSplits(segments, hasAlt);

  // Halves by moving time: the comparison is about duration, not distance.
  const half = { a: [] as Segment[], b: [] as Segment[] };
  let elapsed = 0;
  for (const seg of segments) {
    (elapsed + seg.dt / 2 < movingSeconds / 2 ? half.a : half.b).push(seg);
    elapsed += seg.dt;
  }
  const sum = (xs: Segment[], key: "dt" | "dd" | "eq") =>
    xs.reduce((s, x) => s + x[key], 0);
  const meanHr = (xs: Segment[]) =>
    weightedMean(xs.map((x) => ({ value: x.hr, weight: x.dt })));

  const paceA = sum(half.a, "dt") / sum(half.a, "dd");
  const paceB = sum(half.b, "dt") / sum(half.b, "dd");
  const splitPct =
    Number.isFinite(paceA) && Number.isFinite(paceB) && paceA > 0
      ? ((paceB - paceA) / paceA) * 100
      : null;

  // Decoupling needs a run long enough for drift to show and a heart rate
  // trace that covers it; a strap that dropped out for half the run would
  // otherwise produce a confident number from nothing.
  const hrSeconds = segments.reduce((s, x) => s + (x.hr != null ? x.dt : 0), 0);
  const hrA = meanHr(half.a);
  const hrB = meanHr(half.b);
  let decouplingPct: number | null = null;
  let hrDriftBpm: number | null = null;
  if (
    movingSeconds >= 20 * 60 &&
    hrSeconds / movingSeconds >= 0.8 &&
    hrA != null &&
    hrB != null &&
    hrA > 0 &&
    hrB > 0
  ) {
    const efA = sum(half.a, "eq") / sum(half.a, "dt") / hrA;
    const efB = sum(half.b, "eq") / sum(half.b, "dt") / hrB;
    decouplingPct = ((efA - efB) / efA) * 100;
    hrDriftBpm = hrB - hrA;
  }

  const fullKm = splits.filter((s) => s.distanceM >= 999);
  let paceVariabilityPct: number | null = null;
  if (fullKm.length >= 3) {
    const mean = fullKm.reduce((s, x) => s + x.paceSecPerKm, 0) / fullKm.length;
    const variance =
      fullKm.reduce((s, x) => s + (x.paceSecPerKm - mean) ** 2, 0) /
      fullKm.length;
    paceVariabilityPct = (Math.sqrt(variance) / mean) * 100;
  }

  // Best efforts run on the clock, not on moving time: a recovery spent
  // standing inside the window is part of how long that distance took.
  const track = [{ t: 0, d: 0 }];
  for (let i = 1; i < samples.length; i += 1) {
    const dt = samples[i]!.t - samples[i - 1]!.t;
    const dd = samples[i]!.d - samples[i - 1]!.d;
    if (dt <= 0 || dd < 0) continue;
    const prev = track[track.length - 1]!;
    track.push({ t: prev.t + dt, d: prev.d + dd });
  }

  return {
    distanceM,
    movingSeconds,
    paceSecPerKm: (movingSeconds / distanceM) * 1000,
    gapSecPerKm: hasAlt ? (movingSeconds / eqTotal) * 1000 : null,
    elevGainM: hasAlt ? segments.reduce((s, x) => s + x.up, 0) : null,
    splits,
    splitPct,
    paceVariabilityPct,
    decouplingPct,
    hrDriftBpm,
    bestEfforts: bestEfforts(track),
  };
}
