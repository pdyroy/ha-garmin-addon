import type {
  TrainingLoadMetrics,
  TrainingStatusResult,
  TrainingStatusType,
} from "../types";

/**
 * TRAINING STATUS CLASSIFICATION
 *
 * Determines whether an athlete's training is productive, maintaining,
 * detraining, overreaching, peaking, or in recovery.
 *
 * Based on the interaction between:
 * 1. VO2max trend (fitness trajectory)
 * 2. Training load (CTL/ATL/TSB/ACWR)
 *
 * Ref: Meeusen R et al. Prevention, diagnosis, and treatment of the
 *      overtraining syndrome: Joint consensus statement of the ECSS and
 *      the ACSM. Eur J Sport Sci. 2013;13(1):1-24.
 *
 * Ref: Mujika I, Padilla S. Scientific bases for precompetition tapering
 *      strategies. Med Sci Sports Exerc. 2003;35(7):1182-1187.
 *   → Taper = 41-60% volume reduction over 2 weeks optimizes performance
 *
 * Classification matrix:
 * ┌─────────────────┬───────────────┬───────────────┬──────────────────┐
 * │                 │ VO2max ↑      │ VO2max →      │ VO2max ↓         │
 * ├─────────────────┼───────────────┼───────────────┼──────────────────┤
 * │ Load optimal    │ Productive    │ Maintaining   │ Unproductive     │
 * │ Load low        │ Recovery      │ Detraining    │ Detraining       │
 * │ Load high       │ Productive*   │ Overreaching  │ Overreaching     │
 * │ Load tapering   │ Peaking       │ Peaking       │ Recovery         │
 * └─────────────────┴───────────────┴───────────────┴──────────────────┘
 * * If load is high AND VO2max improving, athlete is adapting well
 */
export function classifyTrainingStatus(
  vo2maxTrend: number, // ml/kg/min change over 4 weeks (positive = improving)
  loadMetrics: TrainingLoadMetrics,
): TrainingStatusResult {
  const { acwr, tsb, rampRate } = loadMetrics;

  // Determine load category
  const loadCategory = categorizeLoad(acwr, rampRate, tsb);

  // Determine VO2max direction
  // Thresholds: >0.5 per 4wk = improving, <-0.5 = declining
  const vo2maxDirection =
    vo2maxTrend > 0.5 ? "up" : vo2maxTrend < -0.5 ? "down" : "stable";

  let status: TrainingStatusType;
  let explanation: string;
  let recommendation: string;

  if (loadCategory === "tapering") {
    if (vo2maxDirection === "down") {
      status = "recovery";
      explanation =
        "Die Trainingslast ist reduziert und die VO2max sinkt. Dein Körper braucht womöglich mehr Erholung.";
      recommendation =
        "Reduziert weitertrainieren. Stabilisiert sich die VO2max in 1–2 Wochen nicht, die Last schrittweise erhöhen.";
    } else {
      status = "peaking";
      explanation =
        "Du taperst bei gehaltener oder steigender Fitness — der ideale Zustand vor einem Wettkampf.";
      recommendation =
        "Das Tapering so beibehalten. Jetzt ist das beste Fenster für einen Wettkampf oder eine Schlüsseleinheit. (Mujika & Padilla 2003)";
    }
  } else if (loadCategory === "low") {
    if (vo2maxDirection === "up") {
      status = "recovery";
      explanation =
        "Niedrige Trainingslast, aber die Fitness steigt noch — wahrscheinlich Erholung nach einem harten Block.";
      recommendation =
        "Gute Erholungsphase. Die Last wieder steigern, sobald die Readiness auf „Hoch“ oder „Optimal“ zurück ist.";
    } else {
      status = "detraining";
      explanation =
        "Die Trainingslast reicht nicht, um die Fitness zu halten. Die VO2max stagniert oder sinkt.";
      recommendation =
        "Den Umfang schrittweise erhöhen, Ziel ACWR 0,8–1,0 in den nächsten zwei Wochen. Plötzliche Sprünge vermeiden.";
    }
  } else if (loadCategory === "high") {
    if (vo2maxDirection === "up") {
      status = "productive";
      explanation =
        "Hohe Trainingslast UND steigende VO2max — dein Körper passt sich gut an den Reiz an.";
      recommendation =
        "So weitermachen, aber die Erholung genau beobachten. Auf genug Schlaf und Ernährung achten.";
    } else {
      status = "overreaching";
      explanation =
        "Die Trainingslast ist hoch, die Fitness steigt aber nicht oder sinkt — Zeichen funktioneller Überlastung.";
      recommendation =
        "Den Umfang für 1–2 Wochen um 30–40 % senken. (Meeusen et al. 2013: funktionelle Überlastung ist mit ausreichend Ruhe umkehrbar)";
    }
  } else {
    // Optimal load
    if (vo2maxDirection === "up") {
      status = "productive";
      explanation =
        "Die Trainingslast ist gut dosiert und die VO2max steigt. Sehr gute Anpassung.";
      recommendation =
        "Dranbleiben — die Last um höchstens 5–8 % pro Woche steigern.";
    } else if (vo2maxDirection === "down") {
      status = "unproductive";
      explanation =
        "Die Trainingslast wirkt passend, aber die VO2max sinkt. Das kann auf Stress außerhalb des Trainings hindeuten (Schlaf, Ernährung, Krankheit).";
      recommendation =
        "Erholungsfaktoren prüfen: Schlafqualität, Ernährung, Alltagsstress. Eine Deload-Phase von 3–5 Tagen erwägen.";
    } else {
      status = "maintaining";
      explanation =
        "Trainingslast und Fitness sind beide stabil. Gut für Erhaltungsphasen.";
      recommendation =
        "Willst du dich verbessern, steigere schrittweise Umfang oder Intensität (nicht beides). Ist Halten das Ziel, mach weiter wie bisher.";
    }
  }

  return { status, vo2maxTrend, explanation, recommendation };
}

function categorizeLoad(
  acwr: number,
  rampRate: number,
  tsb: number,
): "low" | "optimal" | "high" | "tapering" {
  // Tapering: TSB becoming more positive (freshening up) + decreasing load
  if (tsb > 10 && rampRate < -2) return "tapering";

  // Low load: ACWR < 0.6 (Gabbett 2016)
  if (acwr < 0.6) return "low";

  // High load: ACWR > 1.3 or ramp rate > 8 pts/week (Coggan guideline)
  if (acwr > 1.3 || rampRate > 8) return "high";

  // Optimal: ACWR 0.8-1.3 (Hulin et al. 2016)
  return "optimal";
}

/**
 * Estimate recovery time in hours.
 *
 * Based on session type and current readiness:
 *
 * Ref: Hausswirth C, Mujika I. Recovery for Performance in Sport.
 *      Human Kinetics, 2013.
 *
 * Base recovery by session intensity:
 * - Easy/recovery: 12-24h
 * - Moderate (tempo, sweet spot): 24-48h
 * - Hard (VO2max intervals, heavy strength): 48-72h
 * - Maximal (race, all-out test): 72-96h
 *
 * Modifiers:
 * - Readiness > 80 (Prime): -20% recovery time
 * - Readiness 60-80 (High): no modifier
 * - Readiness 40-60 (Moderate): +20% recovery time
 * - Readiness < 40 (Low/Poor): +40% recovery time
 * - Age > 40: +10% per decade over 40
 * - Sleep debt > 60 min: +15%
 */
export function estimateRecoveryTime(
  sessionStrain: number,
  readinessScore: number,
  age: number | null,
  sleepDebtMinutes: number | null,
): { hoursUntilRecovered: number; factors: string[] } {
  const factors: string[] = [];

  // Base recovery from strain level (Hausswirth & Mujika 2013)
  let baseHours: number;
  if (sessionStrain <= 5) {
    baseHours = 18; // easy session
    factors.push("Lockere Einheit: Basis 12–24 h Erholung");
  } else if (sessionStrain <= 10) {
    baseHours = 36; // moderate session
    factors.push("Moderate Einheit: Basis 24–48 h Erholung");
  } else if (sessionStrain <= 16) {
    baseHours = 60; // hard session
    factors.push("Harte Einheit: Basis 48–72 h Erholung");
  } else {
    baseHours = 84; // maximal effort
    factors.push("Maximale Belastung: Basis 72–96 h Erholung");
  }

  // Readiness modifier
  let modifier = 1.0;
  if (readinessScore >= 80) {
    modifier *= 0.8;
    factors.push("Optimale Readiness: −20 % Erholungszeit");
  } else if (readinessScore >= 60) {
    // No modifier
  } else if (readinessScore >= 40) {
    modifier *= 1.2;
    factors.push("Moderate Readiness: +20 % Erholungszeit");
  } else {
    modifier *= 1.4;
    factors.push("Niedrige Readiness: +40 % Erholungszeit");
  }

  // Age modifier (10% per decade over 40)
  if (age !== null && age > 40) {
    const decades = (age - 40) / 10;
    modifier *= 1 + decades * 0.1;
    factors.push(`Alter ${age}: +${Math.round(decades * 10)} % Erholungszeit`);
  }

  // Sleep debt modifier
  if (sleepDebtMinutes !== null && sleepDebtMinutes > 60) {
    modifier *= 1.15;
    factors.push("Schlafdefizit > 1 h: +15 % Erholungszeit");
  }

  const hoursUntilRecovered = Math.round(baseHours * modifier);

  return {
    hoursUntilRecovered: Math.min(96, Math.max(6, hoursUntilRecovered)),
    factors,
  };
}
