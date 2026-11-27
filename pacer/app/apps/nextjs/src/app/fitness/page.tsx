"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { Glyph } from "~/components/glyph";
import { PageShell } from "~/components/page-shell";
import { TONE_TEXT } from "~/components/tone";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtDelta, fmtNum } from "~/lib/format-number";
import { TRAINING_STATUS } from "~/lib/training-status";
import { useTRPC } from "~/trpc/react";
import { DateRangeSelector } from "../_components/date-range-selector";
import { SectionHeader } from "../_components/info-button";
import { LoadForecastCard } from "../_components/load-forecast-card";
import { PercentileFigure } from "../_components/population-compare";

/* ─────────────── constants ─────────────── */

const TREND_BADGE: Record<
  string,
  { icon: string; label: string; cls: string }
> = {
  improving: {
    icon: "↑",
    label: "Steigend",
    cls: "bg-good/20 text-good",
  },
  stable: {
    icon: "→",
    label: "Stabil",
    cls: "bg-caution/20 text-caution",
  },
  declining: {
    icon: "↓",
    label: "Sinkend",
    cls: "bg-concern/20 text-concern",
  },
};

const DISTANCE_LABELS: Record<string, string> = {
  "5K": "5K",
  "10K": "10K",
  half_marathon: "Halbmarathon",
  marathon: "Marathon",
};

// The verdict, the percentile and the fitness age all come from the engine's
// one reference table, so no two of them can disagree. The middle half of
// the reference group is the normal case and carries no status colour.
const FITNESS_LEVEL: Record<
  "above" | "average" | "below",
  { label: string; tone?: Tone }
> = {
  above: { label: "Oberes Viertel", tone: "good" },
  average: { label: "Mittlere Hälfte" },
  below: { label: "Unteres Viertel", tone: "caution" },
};

function pacePerKm(seconds: number, distanceMeters: number): string {
  const totalSecondsPerKm = seconds / (distanceMeters / 1000);
  const mins = Math.floor(totalSecondsPerKm / 60);
  const secs = Math.round(totalSecondsPerKm % 60);
  return `${mins}:${secs.toString().padStart(2, "0")} /km`;
}

function fmtDateShort(d: string, timezone: string): string {
  return formatDateInTz(d, timezone, { month: "short", day: "numeric" });
}

/* ── Confidence interval helper ── */
function confidenceInterval(count: number): number {
  if (count > 30) return 3;
  if (count >= 15) return 5;
  return 8;
}

/** Format seconds as MM:SS or H:MM:SS */
function fmtTime(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.round(secs % 60);
  if (h > 0)
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Apply ± interval to formatted time string */
function fmtWithInterval(secs: number, pct: number): string {
  const delta = secs * (pct / 100);
  return `${fmtTime(secs)} ± ${fmtTime(delta)}`;
}

/**
 * Daniels VDOT pace calculation (simplified).
 * pace_sec_per_km = 1000 / (vo2max * fraction * 0.01 * 3.5 / 0.03)
 * Simplified running economy model.
 */
function vdotPace(vo2max: number, fraction: number): string {
  const vo2 = vo2max * fraction;
  const speed_m_per_min = (vo2 - 3.5) / 0.2; // inverse of VO2 = 3.5 + 0.2*speed (m/min)
  if (speed_m_per_min <= 0) return "—";
  const secPerKm = (1000 / speed_m_per_min) * 60;
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${s.toString().padStart(2, "0")}/km`;
}

/* ─────────────── page ─────────────── */

export default function FitnessPage() {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const [chartDays, setChartDays] = useState(90);

  const vo2max = useQuery(
    trpc.analytics.getVO2maxHistory.queryOptions({ days: chartDays }),
  );
  const racePredictions = useQuery(
    trpc.analytics.getRacePredictions.queryOptions(),
  );
  const trainingStatus = useQuery(
    trpc.analytics.getTrainingStatus.queryOptions(),
  );
  const recentActivities = useQuery(
    trpc.activity.list.queryOptions({ days: chartDays, sportType: "running" }),
  );
  const trainingLoads = useQuery(
    trpc.analytics.getTrainingLoads.queryOptions(),
  );

  // Use the server-computed best estimate so the hero card stays in sync
  // with the AI coach context which uses the same pickBestVO2maxEstimate
  // picker in packages/api/src/lib/vo2max.ts (fixes #164 VO2max drift).
  const latestVO2max = useMemo(
    () => vo2max.data?.latestBest ?? null,
    [vo2max.data],
  );

  const trend = vo2max.data?.trend;
  const fitnessAge = vo2max.data?.fitnessAge ?? null;
  const trendInfo = trend ? TREND_BADGE[trend.trend] : null;
  const levelTone = fitnessAge
    ? FITNESS_LEVEL[fitnessAge.level].tone
    : undefined;

  // Chart data (chronological order) — used for the combined "best" series
  const chartData = useMemo(() => {
    if (!vo2max.data?.estimates?.length) return [];
    return [...vo2max.data.estimates].reverse().map((e) => ({
      date: fmtDateShort(e.date, timezone),
      fullDate: e.date,
      value: e.value,
      sport: e.sport,
      source: e.source,
    }));
  }, [vo2max.data, timezone]);

  // Garmin official VO2max data (Firstbeat-based).
  // Garmin Firstbeat only emits VO2max after qualifying outdoor runs
  // (~once every 1-2 weeks), so the selected window (7d / 14d / 28d) is
  // often empty. Fall back to the most recent readings unconditionally so
  // the chart always has something to show when Garmin data exists at all.
  const garminChartData = useMemo(() => {
    const inWindow = vo2max.data?.garminEstimates ?? [];
    if (inWindow.length > 0) {
      return [...inWindow].reverse().map((e) => ({
        date: fmtDateShort(e.date, timezone),
        fullDate: e.date,
        value: e.value,
      }));
    }
    const recent = vo2max.data?.garminEstimatesRecent ?? [];
    if (recent.length === 0) return [];
    return [...recent].reverse().map((e) => ({
      date: fmtDateShort(e.date, timezone),
      fullDate: e.date,
      value: e.value,
    }));
  }, [vo2max.data, timezone]);

  const garminUsingFallback =
    (vo2max.data?.garminEstimates?.length ?? 0) === 0 &&
    (vo2max.data?.garminEstimatesRecent?.length ?? 0) > 0;

  // UTH formula estimate data
  const uthChartData = useMemo(() => {
    if (!vo2max.data?.uthEstimates?.length) return [];
    return [...vo2max.data.uthEstimates].reverse().map((e) => ({
      date: fmtDateShort(e.date, timezone),
      fullDate: e.date,
      value: e.value,
    }));
  }, [vo2max.data, timezone]);

  // Trendline helper: simple linear regression overlay
  function computeTrendline(
    data: { date: string; fullDate: string; value: number }[],
  ) {
    if (data.length < 4) return [];
    const n = data.length;
    const sumX = (n * (n - 1)) / 2;
    const sumY = data.reduce((s, d) => s + d.value, 0);
    const sumXY = data.reduce((s, d, i) => s + i * d.value, 0);
    const sumXX = data.reduce((s, _, i) => s + i * i, 0);
    const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;
    return data.map((d, i) => ({
      ...d,
      trendline: Number((intercept + slope * i).toFixed(1)),
    }));
  }

  const garminTrendlineData = useMemo(
    () => computeTrendline(garminChartData),
    [garminChartData],
  );
  const uthTrendlineData = useMemo(
    () => computeTrendline(uthChartData),
    [uthChartData],
  );

  // Fallback trendline for combined chart (used when neither source-specific chart has data)
  const trendlineData = useMemo(() => computeTrendline(chartData), [chartData]);

  /* ── Workout count for confidence ── */
  const workoutCount90d = useMemo(() => {
    return (recentActivities.data ?? []).length;
  }, [recentActivities.data]);

  const ciPct = confidenceInterval(workoutCount90d);

  /* ── Race history comparison ── */
  interface Activity {
    id: string;
    sportType?: string | null;
    durationMinutes?: number | null;
    distanceMeters?: number | null;
    avgPaceSecPerKm?: number | null;
    startedAt?: Date | string | null;
  }
  interface RacePred {
    distance: string;
    distanceMeters: number;
    predictedSeconds: number;
    predictedFormatted: string;
    vo2maxUsed: number;
  }

  const RACE_DISTANCES: Record<string, number> = {
    "5K": 5000,
    "10K": 10000,
    half_marathon: 21097,
    marathon: 42195,
  };
  const DISTANCE_LABEL: Record<string, string> = {
    "5K": "5K",
    "10K": "10K",
    half_marathon: "Halbmarathon",
    marathon: "Marathon",
  };

  const raceHistory = useMemo(() => {
    const acts = (recentActivities.data ?? []) as Activity[];
    const preds = (racePredictions.data ?? []) as RacePred[];
    return preds.flatMap((pred) => {
      const targetDist = RACE_DISTANCES[pred.distance] ?? pred.distanceMeters;
      const matching = acts.filter(
        (a) =>
          a.distanceMeters != null &&
          Math.abs(a.distanceMeters - targetDist) / targetDist < 0.1 &&
          a.durationMinutes != null &&
          // Exclude walks misclassified as runs. A 5K at >8:00/km
          // (480 s/km) pace is almost certainly a walk regardless of
          // what `sportType` says — Garmin will occasionally label
          // long brisk walks as `running`. Only count entries whose
          // pace is plausible for a *run* at that distance.
          (a.avgPaceSecPerKm == null || a.avgPaceSecPerKm < 480),
      );
      return matching.slice(0, 2).map((a) => {
        const actualSecs = (a.durationMinutes ?? 0) * 60;
        const diffSecs = actualSecs - pred.predictedSeconds;
        return {
          distance: DISTANCE_LABEL[pred.distance] ?? pred.distance,
          actual: fmtTime(actualSecs),
          predicted: pred.predictedFormatted,
          diff: diffSecs,
          diffFmt: `${diffSecs >= 0 ? "+" : ""}${fmtTime(Math.abs(diffSecs))}`,
          date: a.startedAt
            ? formatDateInTz(a.startedAt, timezone, {
                month: "short",
                day: "numeric",
              })
            : "",
        };
      });
    });
  }, [recentActivities.data, racePredictions.data, timezone]);

  /* ── Running Shape gauge (0–100) ── */
  const runningShape = useMemo(() => {
    let score = 50;
    // VO2max trend bonus
    if (trend?.trend === "improving") score += 20;
    else if (trend?.trend === "declining") score -= 10;
    // ACWR adjustment
    const acwr = trainingLoads.data?.acwr;
    if (acwr != null) {
      if (acwr < 0.8) score -= 20;
      else if (acwr > 1.5) score -= 10;
      else if (acwr >= 0.8 && acwr <= 1.3) score += 10;
    }
    // Workout volume bonus
    if (workoutCount90d >= 30) score += 20;
    else if (workoutCount90d >= 15) score += 10;
    return Math.min(100, Math.max(0, score));
  }, [trend, trainingLoads.data, workoutCount90d]);

  return (
    <PageShell density="data">
      <div className="space-y-4">
        {/* ── Header ── */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="page-title">Fitness &amp; Leistung</h1>
            <p className="text-muted-foreground text-sm">
              VO2max &amp; Rennprognosen
            </p>
          </div>
          {trendInfo && (
            <span
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold",
                trendInfo.cls,
              )}
            >
              <Glyph emoji={trendInfo.icon} /> {trendInfo.label}
            </span>
          )}
        </div>

        {/* ── Date Range ── */}
        <DateRangeSelector value={chartDays} onChange={setChartDays} />

        {/* ── Current VO2max Hero ── */}
        {vo2max.isLoading ? (
          <div className="panel animate-pulse p-6">
            <div className="bg-muted mx-auto h-16 w-24 rounded" />
            <div className="bg-muted mx-auto mt-3 h-4 w-32 rounded" />
          </div>
        ) : latestVO2max ? (
          <div className="panel p-6 text-center">
            <p className="text-sm font-medium">Aktueller VO2max</p>
            <p className="text-info mt-1 text-5xl font-bold">
              {fmtNum(latestVO2max.value, 1)}
            </p>
            <p className="text-muted-foreground mt-1 text-sm">ml/kg/min</p>
            <p className="text-muted-foreground mt-1 text-xs">
              via{" "}
              {latestVO2max.source === "garmin_official"
                ? "Garmin Firstbeat"
                : latestVO2max.source === "running_pace_hr"
                  ? "Pace+HF-Modell"
                  : latestVO2max.source === "cooper"
                    ? "Cooper-Test"
                    : latestVO2max.source === "uth_method" ||
                        latestVO2max.source === "uth_ratio"
                      ? "UTH-Methode"
                      : latestVO2max.source}
            </p>
            {fitnessAge && (
              <p className="mt-2 text-sm">
                <span
                  className={cn(
                    "font-semibold",
                    levelTone && TONE_TEXT[levelTone],
                  )}
                >
                  {FITNESS_LEVEL[fitnessAge.level].label}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  deiner Altersgruppe
                </span>
              </p>
            )}
            {trend && (
              <p className="text-muted-foreground mt-1 text-xs">
                {fmtDelta(trend.slopePerWeek, 2)} /Woche
              </p>
            )}
          </div>
        ) : (
          <div className="panel p-6 text-center">
            <p className="text-muted-foreground text-sm">
              Noch keine VO2max-Daten verfügbar. Absolviere ein paar Läufe mit
              Herzfrequenzmessung, um deine Werte zu sehen.
            </p>
          </div>
        )}

        {/* ── Percentile and fitness age: two readings of one table ── */}
        {fitnessAge && latestVO2max && (
          <div className="panel p-6">
            <SectionHeader
              title="Vergleich mit deiner Altersgruppe"
              info="Vergleicht deinen VO2max mit Menschen deines Alters und Geschlechts. Perzentil: der Anteil der Vergleichsgruppe mit einem niedrigeren VO2max. Fitnessalter: das Alter, in dem der Median der Vergleichsgruppe genau deinen VO2max hat — dieselbe Tabelle, anders gelesen, und kein biologisches Alter. Quelle: Kaminsky LA, Arena R, Myers J. Reference Standards for Cardiorespiratory Fitness Measured With Cardiopulmonary Exercise Testing: Data From the Fitness Registry and the Importance of Exercise National Database (FRIEND). Mayo Clin Proc 2015;90(11):1515-1523 — 7783 Laufbandtests mit direkt gemessenem VO2max, 20 bis 79 Jahre, ohne Herz-Kreislauf-Erkrankung, aus acht US-Laboren; es ist die Tabelle, die auch die ACSM-Leitlinien (2021) abdrucken. Zwischen den Altersdekaden wird linear interpoliert. Grenzen: Die Vergleichsgruppe sind Menschen, die in den USA einen Belastungstest gemacht haben — nah an der Gesamtbevölkerung, aber nicht dasselbe. Die Tabelle endet beim 5. und beim 95. Perzentil. Und deine Uhr schätzt den VO2max, das Register hat ihn gemessen. Deshalb zählt der Verlauf mehr als die einzelne Zahl."
              className="mb-3"
            />
            <PercentileFigure
              comparison={fitnessAge}
              value={latestVO2max.value}
              format={(v) => fmtNum(v, 1)}
              predicate="haben einen niedrigeren VO2max"
              tone={levelTone}
            />

            <div className="mt-4 border-t pt-4">
              <p className="text-sm font-medium">Fitnessalter</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p
                  className={cn(
                    "text-3xl font-bold",
                    levelTone && TONE_TEXT[levelTone],
                  )}
                >
                  {fitnessAge.clamped &&
                    (fitnessAge.fitnessAge < 50 ? "≤ " : "≥ ")}
                  {fitnessAge.fitnessAge}
                </p>
                <p className="text-muted-foreground text-sm">Jahre</p>
              </div>
              <p className="mt-2 text-sm">
                {fitnessAge.deltaYears === 0
                  ? "Entspricht deinem tatsächlichen Alter."
                  : fitnessAge.deltaYears < 0
                    ? `${fitnessAge.clamped ? "Mindestens " : ""}${Math.abs(fitnessAge.deltaYears)} Jahre jünger als dein tatsächliches Alter.`
                    : `${fitnessAge.clamped ? "Mindestens " : ""}${fitnessAge.deltaYears} Jahre älter als dein tatsächliches Alter.`}
              </p>
              <p className="caption mt-1">
                Median in deinem Alter: {fmtNum(fitnessAge.reference.median, 1)}{" "}
                ml/kg/min
                {fitnessAge.method === "pooled" &&
                  " · Geschlecht nicht hinterlegt, Mittel aus beiden Tabellen"}
              </p>
            </div>
          </div>
        )}

        {/* ── Forward-looking load & VO2max forecast ── */}
        <LoadForecastCard />

        {/* ── Garmin VO2 Max Chart ── */}
        {garminChartData.length > 0 ? (
          <div className="panel p-4">
            <SectionHeader
              title={
                garminUsingFallback
                  ? `Garmin VO2 Max — letzte ${garminChartData.length} Messung${garminChartData.length === 1 ? "" : "en"}`
                  : `Garmin VO2 Max — ${garminChartData.length} Messung${garminChartData.length === 1 ? "" : "en"} in ${chartDays}d`
              }
              info="Offizieller VO2max-Wert von deinem Garmin-Gerät, berechnet von Firstbeat Analytics anhand von GPS-Tempo und Herzfrequenzdaten während Läufen. Dies ist die genaueste verfügbare wearable-basierte Schätzung. Werte werden nach qualifizierenden Läufen aktualisiert (12+ Min, im Freien, mit Herzfrequenz). Quelle: Firstbeat Technologies. (2014). VO2max Estimation from Wrist-Based Heart Rate and Speed. Firstbeat White Paper."
              className="mb-3"
            />
            {garminUsingFallback && (
              <p className="text-muted-foreground mb-3 text-xs">
                ℹ️ Keine Garmin-VO2max-Aktualisierung in den letzten {chartDays}{" "}
                Tagen — Garmin erfasst nur nach qualifizierenden Läufen im
                Freien (12+ Min mit Herzfrequenz). Es werden stattdessen deine
                letzten Messungen angezeigt.
              </p>
            )}
            {!garminUsingFallback && garminChartData.length < 3 && (
              <p className="text-muted-foreground mb-3 text-xs">
                ℹ️ Garmin erfasst VO2max nur nach qualifizierenden Läufen im
                Freien (12+ Min mit Herzfrequenz). Wenige Datenpunkte sind
                normal — lauf weiter, um mehr Werte zu sehen.
              </p>
            )}
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart
                data={
                  garminTrendlineData.length > 0
                    ? garminTrendlineData
                    : garminChartData
                }
                margin={{ top: 5, right: 5, left: -10, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="garminFill" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="var(--info)"
                      stopOpacity={0.4}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--info)"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  width={36}
                  domain={[
                    (dataMin: number) => Math.floor(dataMin - 1),
                    (dataMax: number) => Math.ceil(dataMax + 1),
                  ]}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    color: "var(--popover-foreground)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="value"
                  stroke="var(--info)"
                  fill="url(#garminFill)"
                  strokeWidth={2}
                  name="Garmin VO2max"
                  dot={{ fill: "var(--info)", r: 3 }}
                />
                {garminTrendlineData.length > 0 && (
                  <Line
                    type="monotone"
                    dataKey="trendline"
                    stroke="var(--muted-foreground)"
                    strokeWidth={1.5}
                    strokeDasharray="6 3"
                    dot={false}
                    name="Trend"
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="panel p-4">
            <SectionHeader
              title="Garmin VO2 Max"
              info="Offizieller VO2max-Wert von deinem Garmin-Gerät. Garmin erfasst VO2max nur nach qualifizierenden Läufen im Freien (12+ Min mit Herzfrequenz)."
              className="mb-3"
            />
            <p className="text-muted-foreground text-sm">
              Noch keine Garmin-VO2max-Messungen. Garmin erfasst diese nur nach
              einem qualifizierenden Lauf im Freien (12+ Minuten mit
              Herzfrequenz). Sobald du einen absolvierst, wird der Wert von
              Garmin Connect synchronisiert.
            </p>
          </div>
        )}

        {/* ── Estimated VO2 Max (UTH Formula) Chart ── */}
        {uthChartData.length > 0 && (
          <div className="panel p-4">
            <SectionHeader
              title={`Geschätzter VO2 Max (UTH-Methode) — ${uthChartData.length} Schätzung${uthChartData.length === 1 ? "" : "en"} in ${chartDays}d`}
              info="VO2max geschätzt mit der Uth-Methode: VO2max = 15,3 × (HFmax / HFruhe). Diese Formel nutzt nur Ruhe- und Maximalpuls und kann daher durch Schwankungen des Ruhepulses stark tagesabhängig variieren. Genauigkeit ±5 ml/kg/min — nützlich als grobe Orientierung, aber weniger zuverlässig als Garmins Firstbeat-basierter Wert. Quelle: Uth N et al. (2004) Eur J Appl Physiol 91:111-115."
              className="mb-3"
            />
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart
                data={
                  uthTrendlineData.length > 0 ? uthTrendlineData : uthChartData
                }
                margin={{ top: 5, right: 5, left: -10, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="uthFill" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="var(--caution)"
                      stopOpacity={0.4}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--caution)"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  width={36}
                  domain={[
                    (dataMin: number) => Math.floor(dataMin - 1),
                    (dataMax: number) => Math.ceil(dataMax + 1),
                  ]}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    color: "var(--popover-foreground)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="value"
                  stroke="var(--caution)"
                  fill="url(#uthFill)"
                  strokeWidth={2}
                  name="UTH-Schätzung"
                  dot={{ fill: "var(--caution)", r: 3 }}
                />
                {uthTrendlineData.length > 0 && (
                  <Line
                    type="monotone"
                    dataKey="trendline"
                    stroke="var(--muted-foreground)"
                    strokeWidth={1.5}
                    strokeDasharray="6 3"
                    dot={false}
                    name="Trend"
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* ── Combined VO2max Trend (fallback when no source-specific data) ── */}
        {garminChartData.length === 0 &&
          uthChartData.length === 0 &&
          chartData.length > 0 && (
            <div className="panel p-4">
              <SectionHeader
                title={`VO2max-Trend — ${chartData.length} Schätzung${chartData.length === 1 ? "" : "en"} in ${chartDays}d`}
                info="VO2max = maximale Sauerstoffaufnahme, der Goldstandard der kardiorespiratorischen Fitness (ml/kg/min). Schätzmethoden: (1) Laufen: VO2 = 3,5 + 0,2×Geschwindigkeit, VO2max = VO2/%HFR. (2) Uth-Verhältnis: 15,3 × maxHF/Ruhepuls. Der Trend nutzt lineare Regression. Ein Zugewinn von 3,5 ml/kg/min senkt das Mortalitätsrisiko um ~15 %. Quelle: ACSM (2021), Uth et al. (2004)."
                className="mb-3"
              />
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart
                  data={
                    (trendlineData.length > 0
                      ? trendlineData
                      : chartData) as Record<string, unknown>[]
                  }
                  margin={{ top: 5, right: 5, left: -10, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="vo2Fill" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor="var(--info)"
                        stopOpacity={0.4}
                      />
                      <stop
                        offset="95%"
                        stopColor="var(--info)"
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    width={44}
                    domain={["dataMin - 2", "dataMax + 2"]}
                    tickFormatter={(v: number) => fmtNum(v, 1)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--popover)",
                      color: "var(--popover-foreground)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(_label, payload) => {
                      if (payload?.[0]?.payload) {
                        const p = payload[0].payload as Record<string, unknown>;
                        const source = p.source
                          ? ` (${p.source as string})`
                          : "";
                        return `${p.date as string}${source}`;
                      }
                      return String(_label ?? "");
                    }}
                  />
                  <Area
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="value"
                    stroke="var(--info)"
                    fill="url(#vo2Fill)"
                    strokeWidth={2}
                    name="VO2max"
                    dot={{ fill: "var(--info)", r: 3 }}
                  />
                  {trendlineData.length > 0 && (
                    <Line
                      type="monotone"
                      dataKey="trendline"
                      stroke="var(--muted-foreground)"
                      strokeWidth={1.5}
                      strokeDasharray="6 3"
                      dot={false}
                      name="Trend"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

        {/* ── Race Predictions ── */}
        <div className="panel p-4">
          <SectionHeader
            title="Rennprognosen"
            info="Geschätzte Rennzeiten nach vereinfachter VDOT-Methode. Formel: raceVO2 = VO2max × Distanzfaktor (5K: 95 %, 10K: 90 %, Halbmarathon: 83 %, Marathon: 78 %). Zeit = Distanz / ((raceVO2 - 3,5) / 0,2). Setzt geeignetes Tapering, Pacing und Bedingungen voraus. Quelle: Daniels J (2013) Daniels' Running Formula."
            className="mb-1"
          />
          {racePredictions.isLoading ? (
            <div className="space-y-3 pt-2">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-muted h-10 animate-pulse rounded-lg"
                />
              ))}
            </div>
          ) : racePredictions.data && racePredictions.data.length > 0 ? (
            <>
              <p className="text-muted-foreground mb-3 text-xs">
                Basierend auf VO2max:{" "}
                <span className="text-info font-semibold">
                  {fmtNum(racePredictions.data[0]?.vo2maxUsed, 1)}
                </span>
                <span className="text-muted-foreground ml-2">
                  · ±{ciPct} % Konfidenz ({workoutCount90d} Workouts/90 Tage)
                </span>
              </p>
              <div className="space-y-2">
                {racePredictions.data.map((pred) => (
                  <div
                    key={pred.distance}
                    className="bg-muted/50 flex items-center justify-between rounded-xl px-4 py-3"
                  >
                    <div>
                      <p className="font-semibold">
                        {DISTANCE_LABELS[pred.distance] ?? pred.distance}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {pacePerKm(pred.predictedSeconds, pred.distanceMeters)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-lg font-bold tabular-nums">
                        {fmtWithInterval(pred.predictedSeconds, ciPct)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-muted-foreground py-4 text-center text-sm">
              Keine Rennprognosen verfügbar. Laufdaten werden benötigt.
            </p>
          )}
        </div>

        {/* ── Race History Comparison ── */}
        {raceHistory.length > 0 && (
          <div className="panel p-4">
            <SectionHeader
              title="Rennhistorie im Vergleich"
              info="Tatsächliche Zeiten aus letzten Laufaktivitäten, abgeglichen mit den prognostizierten Zeiten. Positive Abweichung = langsamer als prognostiziert. Negativ = schneller."
              className="mb-3"
            />
            <div className="space-y-2">
              {raceHistory.map((r, i) => (
                <div
                  key={i}
                  className="bg-muted/50 flex items-center justify-between rounded-xl px-4 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold">{r.distance}</p>
                    <p className="text-muted-foreground text-xs">{r.date}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">{r.actual}</p>
                    <p
                      className={cn(
                        "text-xs font-medium",
                        r.diff > 0 ? "text-concern" : "text-good",
                      )}
                      title="Differenz zwischen deiner tatsächlichen Zielzeit und der VO2max-basierten Prognose. Positiv bedeutet langsamer als prognostiziert; negativ bedeutet schneller."
                      aria-label={`${r.diffFmt} gegenüber Prognose ${r.predicted}. Positiv bedeutet langsamer als prognostiziert; negativ bedeutet schneller.`}
                    >
                      {r.diffFmt} vs. Prognose {r.predicted}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── VDOT Pace Recommendations ── */}
        {latestVO2max && (
          <div className="panel p-4">
            <SectionHeader
              title="Trainingstempo-Empfehlungen"
              info="Daniels-VDOT-basierte Tempozonen, abgeleitet vom aktuellen VO2max. Vereinfachtes Modell: Geschwindigkeit (m/min) = (VO2 - 3,5) / 0,2. Easy = 60-65 % VO2max, Marathon = 83 %, Threshold = 88-92 %, Intervall = 95-100 %. Quelle: Daniels J (2013) Daniels' Running Formula."
              className="mb-3"
            />
            <div className="space-y-2">
              {[
                {
                  label: "Easy",
                  dot: "bg-info",
                  fraction: 0.63,
                  info: "60-65 % VO2max",
                },
                {
                  label: "Marathon",
                  dot: "bg-good",
                  fraction: 0.83,
                  info: "83 % VO2max",
                },
                {
                  label: "Threshold",
                  dot: "bg-caution",
                  fraction: 0.9,
                  info: "88-92 % VO2max",
                },
                {
                  label: "Intervall",
                  dot: "bg-concern",
                  fraction: 0.975,
                  info: "95-100 % VO2max",
                },
              ].map((zone) => (
                <div
                  key={zone.label}
                  className="bg-muted/50 flex items-center justify-between rounded-xl px-4 py-2.5"
                >
                  <div>
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <span
                        aria-hidden
                        className={cn("size-2 rounded-full", zone.dot)}
                      />
                      {zone.label}
                    </p>
                    <p className="text-muted-foreground text-xs">{zone.info}</p>
                  </div>
                  <p className="font-bold tabular-nums">
                    {vdotPace(latestVO2max.value, zone.fraction)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Running Shape Gauge ── */}
        {latestVO2max && (
          <div className="panel p-4">
            <SectionHeader
              title="Laufform"
              info="Zusammengesetzter Score (0–100), basierend auf: VO2max-Trend (+20 steigend, -10 sinkend), Trainingsumfang (bis zu +20), ACWR-Gesundheit (±10-20). Basis: 50."
              className="mb-3"
            />
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <div className="bg-secondary/50 relative h-4 flex-1 overflow-hidden rounded-full">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      runningShape >= 75
                        ? "bg-good"
                        : runningShape >= 50
                          ? "bg-caution"
                          : "bg-concern",
                    )}
                    style={{ width: `${runningShape}%` }}
                  />
                </div>
                <span className="w-10 text-right font-bold">
                  {runningShape}
                </span>
              </div>
              <p
                className={cn(
                  "text-center text-sm font-semibold",
                  runningShape >= 75
                    ? "text-good"
                    : runningShape >= 50
                      ? "text-caution"
                      : "text-concern",
                )}
              >
                {runningShape >= 80
                  ? "Top-Form"
                  : runningShape >= 65
                    ? "Gute Form"
                    : runningShape >= 50
                      ? "Im Aufbau"
                      : "Außer Form"}
              </p>
            </div>
          </div>
        )}

        {/* ── Training Status ── */}
        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <SectionHeader
              title="Training Status"
              info="Aktueller Trainingszustand aus Belastungstrends + Fitnessverlauf. Kategorien: Productive (hohe Belastung + steigender VO2max), Maintaining (ausgeglichen), Overreaching (hohe Belastung + sinkend), Peaking (reduzierter Umfang + stabil), Detraining (niedrige Belastung + sinkend), Recovery (niedrige Belastung + steigend). Methode: CTL/ATL-Verlauf + VO2max-Trend. Quelle: Meeusen et al. (2013) ECSS Overtraining Consensus."
            />
            {trainingStatus.data ? (
              <span
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold capitalize",
                  TRAINING_STATUS[trainingStatus.data.status]?.cls ??
                    "bg-muted text-muted-foreground",
                )}
              >
                {TRAINING_STATUS[trainingStatus.data.status]?.label ??
                  trainingStatus.data.status}
              </span>
            ) : trainingStatus.isLoading ? (
              <div className="bg-muted h-6 w-20 animate-pulse rounded-full" />
            ) : null}
          </div>
          {trainingStatus.isLoading ? (
            <div className="mt-3 space-y-2">
              <div className="bg-muted h-4 w-full animate-pulse rounded" />
              <div className="bg-muted h-4 w-3/4 animate-pulse rounded" />
            </div>
          ) : trainingStatus.data ? (
            <div className="mt-3 space-y-2">
              <p className="text-sm">{trainingStatus.data.explanation}</p>
              {trainingStatus.data.recommendation && (
                <p className="text-muted-foreground text-xs">
                  {trainingStatus.data.recommendation}
                </p>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground mt-3 text-sm">
              Nicht genug Trainingsdaten, um den Status zu bestimmen.
            </p>
          )}
        </div>
      </div>
    </PageShell>
  );
}
