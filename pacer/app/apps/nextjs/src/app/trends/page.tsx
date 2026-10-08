"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@acme/ui";

import { Glyph } from "~/components/glyph";
import { PageShell } from "~/components/page-shell";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtDelta, fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { SectionHeader } from "../_components/info-button";

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

type Period = "7d" | "28d" | "90d" | "180d" | "365d";

const PERIODS: { value: Period; label: string; days: number }[] = [
  { value: "7d", label: "7 T", days: 7 },
  { value: "28d", label: "28 T", days: 28 },
  { value: "90d", label: "90 T", days: 90 },
  { value: "180d", label: "180 T", days: 180 },
  { value: "365d", label: "1 J", days: 365 },
];

const METRIC_COLORS: Record<string, string> = {
  readiness: "var(--good)",
  sleep: "var(--info)",
  hrv: "var(--chart-4)",
  strain: "var(--concern)",
  restingHr: "var(--caution)",
  stress: "var(--concern)",
};

const METRIC_LABELS: Record<string, string> = {
  readiness: "Readiness",
  sleep: "Schlaf",
  sleep_duration: "Schlafdauer",
  sleep_score: "Sleep Score",
  hrv: "HRV",
  next_day_hrv: "HRV am Folgetag",
  strain: "Strain",
  restingHr: "Ruhepuls",
  resting_hr: "Ruhepuls",
  stress: "Stress",
  avg_stress: "Ø Stress",
  steps: "Schritte",
  body_battery: "Body Battery",
  spo2: "SpO₂",
  respiration_rate: "Atemfrequenz",
  training_load: "Training Load",
  tsb: "Form (TSB)",
  ctl: "Fitness (CTL)",
  atl: "Ermüdung (ATL)",
  acwr: "ACWR",
};

const TREND_CATEGORY_LABELS: Record<string, string> = {
  "🔥": "Last",
  "📊": "Daten",
  "💪": "Training",
  "🩺": "Gesundheit",
  "🌙": "Schlaf",
  "😴": "Erholung",
};

// Display-only translations for API enum values. Never used for
// comparisons — the underlying English enum values (t.significance,
// c.strength, c.direction) stay untouched everywhere else.
const SIGNIFICANCE_LABELS: Record<string, string> = {
  high: "hohe",
  medium: "mittlere",
  low: "geringe",
};

const STRENGTH_LABELS: Record<string, string> = {
  strong: "stark",
  moderate: "moderat",
  weak: "schwach",
};

const CORRELATION_DIRECTION_LABELS: Record<string, string> = {
  positive: "positiv",
  negative: "negativ",
};

function prettyMetric(key: string): string {
  if (METRIC_LABELS[key]) return METRIC_LABELS[key];
  return key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

type TrendMetric =
  | "readiness"
  | "sleep"
  | "hrv"
  | "restingHr"
  | "strain"
  | "stress";
type TrendPeriod = "30d" | "90d" | "180d" | "365d";
type CorrelationPeriod = "30d" | "90d" | "180d";

const CHART_METRICS: TrendMetric[] = ["readiness", "sleep", "hrv", "stress"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function daysFor(p: Period): number {
  return PERIODS.find((x) => x.value === p)!.days;
}

function summaryPeriod(p: Period): "7d" | "28d" {
  return p === "7d" ? "7d" : "28d";
}

function trendPeriod(p: Period): TrendPeriod {
  if (p === "7d" || p === "28d") return "30d";
  if (p === "90d") return "90d";
  if (p === "180d") return "180d";
  return "365d";
}

function correlationPeriod(p: Period): CorrelationPeriod {
  if (p === "180d" || p === "365d") return "180d";
  if (p === "90d") return "90d";
  return "30d";
}

function formatDate(iso: string, timezone: string): string {
  return formatDateInTz(iso, timezone, { month: "short", day: "numeric" });
}

function isToday(iso: string): boolean {
  // `nc.date` is normalized to UTC YYYY-MM-DD by the engine (see
  // packages/engine/src/trends/index.ts). Compare against today's UTC date
  // so the label stays consistent with the underlying data.
  return iso === new Date().toISOString().split("T")[0];
}

function splitCategory(description: string): {
  emoji: string;
  label: string;
  text: string;
} | null {
  const emoji = Array.from(description.trim())[0];
  if (!emoji) return null;
  const label = TREND_CATEGORY_LABELS[emoji];
  if (!label) return null;
  return {
    emoji,
    label,
    text: description.trim().slice(emoji.length).trim(),
  };
}

function formatSleep(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}:${m.toString().padStart(2, "0")}`;
}

function directionArrow(d: string | undefined): string {
  if (d === "improving") return "↑";
  if (d === "declining") return "↓";
  return "→";
}

function directionColor(d: string | undefined): string {
  if (d === "improving") return "text-good";
  if (d === "declining") return "text-concern";
  return "text-muted-foreground";
}

function strengthColor(s: string | undefined): string {
  if (s === "strong") return "border-good/60 bg-good/10";
  if (s === "moderate") return "border-caution/60 bg-caution/10";
  return "border-border bg-muted/50";
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function TrendsPage() {
  const [period, setPeriod] = useState<Period>("28d");
  const days = daysFor(period);
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const useSmoothed = days > 90;

  // ---- Summary stats ----
  const summary = useQuery(
    trpc.trends.getSummary.queryOptions({ period: summaryPeriod(period) }),
  );

  // ---- Multi-metric overlay chart (raw or smoothed) ----
  const multiChart = useQuery({
    ...trpc.trends.getMultiMetricChart.queryOptions({
      metrics: CHART_METRICS,
      days,
    }),
    enabled: !useSmoothed,
  });

  const rollingReadiness = useQuery({
    ...trpc.trends.getRollingAverages.queryOptions({
      metric: "readiness",
      days,
      window: 7,
    }),
    enabled: useSmoothed,
  });
  const rollingSleep = useQuery({
    ...trpc.trends.getRollingAverages.queryOptions({
      metric: "sleep",
      days,
      window: 7,
    }),
    enabled: useSmoothed,
  });
  const rollingHrv = useQuery({
    ...trpc.trends.getRollingAverages.queryOptions({
      metric: "hrv",
      days,
      window: 7,
    }),
    enabled: useSmoothed,
  });
  const rollingStress = useQuery({
    ...trpc.trends.getRollingAverages.queryOptions({
      metric: "stress",
      days,
      window: 7,
    }),
    enabled: useSmoothed,
  });

  // ---- Trend analysis per metric ----
  const trendReadiness = useQuery(
    trpc.trends.getLongTermTrend.queryOptions({
      metric: "readiness",
      period: trendPeriod(period),
    }),
  );
  const trendSleep = useQuery(
    trpc.trends.getLongTermTrend.queryOptions({
      metric: "sleep",
      period: trendPeriod(period),
    }),
  );
  const trendHrv = useQuery(
    trpc.trends.getLongTermTrend.queryOptions({
      metric: "hrv",
      period: trendPeriod(period),
    }),
  );
  const trendStrain = useQuery(
    trpc.trends.getLongTermTrend.queryOptions({
      metric: "strain",
      period: trendPeriod(period),
    }),
  );
  const trendStress = useQuery(
    trpc.trends.getLongTermTrend.queryOptions({
      metric: "stress",
      period: trendPeriod(period),
    }),
  );

  // ---- Notable changes ----
  const notableChanges = useQuery(
    trpc.trends.getNotableChanges.queryOptions({
      metric: "readiness",
      days,
    }),
  );

  // ---- Correlations (only when enough data) ----
  const correlations = useQuery({
    ...trpc.analytics.getCorrelations.queryOptions({
      period: correlationPeriod(period),
    }),
    enabled: days >= 28,
  });

  // ---- Build unified chart data ----
  const chartData = useMemo(() => {
    if (useSmoothed) {
      const readinessArr = rollingReadiness.data ?? [];
      const sleepArr = rollingSleep.data ?? [];
      const hrvArr = rollingHrv.data ?? [];
      const stressArr = rollingStress.data ?? [];
      const dateSet = new Set<string>();
      readinessArr.forEach((d) => dateSet.add(d.date));
      sleepArr.forEach((d) => dateSet.add(d.date));
      hrvArr.forEach((d) => dateSet.add(d.date));
      stressArr.forEach((d) => dateSet.add(d.date));
      const dates = [...dateSet].sort();

      const readMap = new Map(readinessArr.map((d) => [d.date, d.value]));
      const sleepMap = new Map(sleepArr.map((d) => [d.date, d.value]));
      const hrvMap = new Map(hrvArr.map((d) => [d.date, d.value]));
      const stressMap = new Map(stressArr.map((d) => [d.date, d.value]));

      return dates.map((date) => ({
        date,
        label: formatDate(date, timezone),
        readiness: readMap.get(date) ?? null,
        sleep: sleepMap.get(date) ?? null,
        hrv: hrvMap.get(date) ?? null,
        stress: stressMap.get(date) ?? null,
      }));
    }

    const raw = multiChart.data as
      | Record<string, { date: string; value: number }[]>
      | undefined;
    if (!raw) return [];

    const dateSet = new Set<string>();
    Object.values(raw).forEach((arr) =>
      arr.forEach((d) => dateSet.add(d.date)),
    );
    const dates = [...dateSet].sort();

    const maps = Object.fromEntries(
      Object.entries(raw).map(([k, arr]) => [
        k,
        new Map(arr.map((d) => [d.date, d.value])),
      ]),
    ) as Record<string, Map<string, number>>;

    return dates.map((date) => ({
      date,
      label: formatDate(date, timezone),
      readiness: maps.readiness?.get(date) ?? null,
      sleep: maps.sleep?.get(date) ?? null,
      hrv: maps.hrv?.get(date) ?? null,
      stress: maps.stress?.get(date) ?? null,
    }));
  }, [
    timezone,
    useSmoothed,
    multiChart.data,
    rollingReadiness.data,
    rollingSleep.data,
    rollingHrv.data,
    rollingStress.data,
  ]);

  const chartLoading = useSmoothed
    ? rollingReadiness.isLoading ||
      rollingSleep.isLoading ||
      rollingHrv.isLoading ||
      rollingStress.isLoading
    : multiChart.isLoading;

  const s = summary.data;
  const trendItems = [
    { key: "readiness", query: trendReadiness },
    { key: "sleep", query: trendSleep },
    { key: "hrv", query: trendHrv },
    { key: "strain", query: trendStrain },
    { key: "stress", query: trendStress },
  ];
  // Drop statistically insignificant correlations (p ≥ 0.05). A pearson r
  // with p = 0.456 is indistinguishable from noise and showing it next to
  // a "strong/moderate/weak" badge implies a relationship that doesn't
  // exist (issue #138: HRV Readiness r=-0.22, p=0.456 was being
  // surfaced with a contradictory negative sign).
  const topCorrelations = (correlations.data ?? [])
    .filter((c) => c.pValue < 0.05)
    .slice(0, 6);

  // ---------------------------------------------------------------------------
  return (
    <PageShell density="data">
      {/* Header */}
      <div className="mb-8">
        <h1 className="page-title">Trends &amp; Analysen</h1>
        <p className="text-muted-foreground text-sm">
          Übersicht – {PERIODS.find((x) => x.value === period)?.label ?? period}
          {useSmoothed ? " · 7-Tage gleitender Durchschnitt" : ""}
        </p>
      </div>

      <div className="space-y-6">
        {/* Period selector */}
        <div className="bg-muted flex gap-1 rounded-lg p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => setPeriod(p.value)}
              className={cn(
                "flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                period === p.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* ---- Summary Stats Row ---- */}
        {summary.isLoading ? (
          <div className="grid-metrics">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-card animate-pulse rounded-xl border p-4"
              >
                <div className="bg-muted mx-auto h-8 w-14 rounded" />
                <div className="bg-muted mx-auto mt-2 h-3 w-20 rounded" />
              </div>
            ))}
          </div>
        ) : s ? (
          <div className="grid-metrics">
            <SummaryCard
              label="Ø Readiness"
              value={s.avgReadiness != null ? String(s.avgReadiness) : "—"}
              trend={trendReadiness.data}
              color={METRIC_COLORS.readiness!}
            />
            <SummaryCard
              label="Ø Schlaf"
              value={formatSleep(s.avgSleepMinutes)}
              trend={trendSleep.data}
              color={METRIC_COLORS.sleep!}
            />
            <SummaryCard
              label="Ø HRV"
              value={s.avgHrv != null ? String(s.avgHrv) : "—"}
              suffix="ms"
              trend={trendHrv.data}
              color={METRIC_COLORS.hrv!}
            />
            <SummaryCard
              label="Ø Stress"
              value={s.avgStress != null ? String(s.avgStress) : "—"}
              trend={trendStrain.data}
              color={METRIC_COLORS.strain!}
            />
          </div>
        ) : null}

        {/* ---- Multi-Metric Overlay Chart ---- */}
        <div className="grid-panels">
          <div className="bg-card rounded-2xl border p-4">
            <SectionHeader
              title="Multi-Metrik-Trend"
              info="Overlay-Diagramm mehrerer Gesundheitskennzahlen auf einer gemeinsamen Zeitachse. Blende Kennzahlen ein oder aus, um Zusammenhänge zu erkennen — sinkt z. B. der Ruhepuls, wenn sich der Schlaf verbessert? Methode: Tageswerte aus der dailyMetrics-Tabelle mit einstellbarem 7- oder 14-Tage gleitendem Durchschnitt. Normalisiert auf eine gemeinsame Skala zum visuellen Vergleich."
              className="mb-4"
            />
            {chartLoading ? (
              <div className="bg-muted h-64 animate-pulse rounded-lg" />
            ) : chartData.length === 0 ? (
              <p className="text-muted-foreground py-12 text-center text-sm">
                Noch keine Daten
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart
                  data={chartData}
                  margin={{ top: 5, right: 5, left: -10, bottom: 0 }}
                >
                  <defs>
                    {CHART_METRICS.map((m) => (
                      <linearGradient
                        key={m}
                        id={`gradient-${m}`}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="5%"
                          stopColor={METRIC_COLORS[m]}
                          stopOpacity={0.3}
                        />
                        <stop
                          offset="95%"
                          stopColor={METRIC_COLORS[m]}
                          stopOpacity={0}
                        />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: "var(--border)" }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    yAxisId="readiness"
                    domain={[0, 100]}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={40}
                  />
                  <YAxis
                    yAxisId="sleep"
                    orientation="right"
                    domain={["auto", "auto"]}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={35}
                    hide
                  />
                  <YAxis
                    yAxisId="hrv"
                    orientation="right"
                    domain={["auto", "auto"]}
                    tick={false}
                    tickLine={false}
                    axisLine={false}
                    width={0}
                    hide
                  />
                  <YAxis
                    yAxisId="stress"
                    orientation="right"
                    domain={[0, 100]}
                    tick={false}
                    tickLine={false}
                    axisLine={false}
                    width={0}
                    hide
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--popover-foreground)",
                    }}
                    labelStyle={{ color: "var(--muted-foreground)" }}
                    formatter={(value: unknown, name: unknown) => {
                      const v = value as number;
                      const n = name as string;
                      if (n === "sleep" && v != null)
                        return [formatSleep(v), "Schlaf"];
                      if (n === "hrv" && v != null)
                        return [`${Math.round(v)} ms`, "HRV"];
                      if (n === "readiness" && v != null)
                        return [`${Math.round(v)}`, "Readiness"];
                      if (n === "stress" && v != null)
                        return [`${Math.round(v)}`, "Stress"];
                      return [`${v}`, METRIC_LABELS[n] ?? n];
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
                    formatter={(value: string) => METRIC_LABELS[value] ?? value}
                  />
                  <Area
                    isAnimationActive={false}
                    yAxisId="readiness"
                    type="monotone"
                    dataKey="readiness"
                    stroke={METRIC_COLORS.readiness}
                    fill={`url(#gradient-readiness)`}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Area
                    isAnimationActive={false}
                    yAxisId="sleep"
                    type="monotone"
                    dataKey="sleep"
                    stroke={METRIC_COLORS.sleep}
                    fill={`url(#gradient-sleep)`}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Area
                    isAnimationActive={false}
                    yAxisId="hrv"
                    type="monotone"
                    dataKey="hrv"
                    stroke={METRIC_COLORS.hrv}
                    fill={`url(#gradient-hrv)`}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Area
                    isAnimationActive={false}
                    yAxisId="stress"
                    type="monotone"
                    dataKey="stress"
                    stroke={METRIC_COLORS.stress}
                    fill={`url(#gradient-stress)`}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* ---- Trend Analysis Cards ---- */}
        <div>
          <SectionHeader
            title="Trend-Analyse"
            info="Statistische Richtung und Stärke der Veränderung je Kennzahl. Methode: Lineare Regression (y = mx + b) über den gewählten Zeitraum. R² gibt die Zuverlässigkeit des Trends an. Pfeile zeigen die Richtung, der Prozentwert die Stärke. Längere Zeiträume liefern zuverlässigere Trends. Quelle: Standardmäßige statistische Regressionsanalyse."
            className="mb-3"
          />
          <div className="grid-metrics">
            {trendItems.map(({ key, query }) => {
              const t = query.data as {
                direction: string;
                rateOfChange: number;
                percentChange: number;
                significance: string;
              } | null;

              return (
                <div key={key} className="bg-card rounded-xl border p-4">
                  <div className="mb-1 flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: METRIC_COLORS[key] }}
                    />
                    <span className="text-sm font-medium">
                      {METRIC_LABELS[key]}
                    </span>
                  </div>
                  {query.isLoading ? (
                    <div className="bg-muted mt-2 h-6 w-20 animate-pulse rounded" />
                  ) : t ? (
                    <>
                      <p
                        className={cn(
                          "text-xl font-bold",
                          directionColor(t.direction),
                        )}
                      >
                        {directionArrow(t.direction)}{" "}
                        {fmtDelta(t.rateOfChange, 1)}/Wo.
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {fmtNum(Math.abs(t.percentChange), 1)} % Veränderung ·{" "}
                        <span
                          className={cn(
                            t.significance === "high"
                              ? "text-good"
                              : t.significance === "medium"
                                ? "text-caution"
                                : "text-muted-foreground",
                          )}
                        >
                          {SIGNIFICANCE_LABELS[t.significance] ??
                            t.significance}{" "}
                          Signifikanz
                        </span>
                      </p>
                    </>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-xs">
                      Nicht genug Daten
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ---- Notable Changes ---- */}
        <div>
          <SectionHeader
            title="Auffällige Veränderungen"
            info="Hebt signifikante Veränderungen hervor, die über die normale Schwankung hinausgehen. Methode: Z-Score-Analyse — markiert Werte, bei denen |z| > 2 Standardabweichungen von deiner persönlichen 30-Tage-Baseline liegt. Kein Tagesrauschen, sondern statistisch bedeutsame Verschiebungen. Quelle: Buchheit M (2014), individuelles Z-Score-Monitoring."
            className="mb-3"
          />
          {notableChanges.isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="bg-card h-14 animate-pulse rounded-xl border"
                />
              ))}
            </div>
          ) : (notableChanges.data ?? []).length === 0 ? (
            <div className="bg-card rounded-xl border p-4">
              <p className="text-muted-foreground text-sm">
                In diesem Zeitraum wurden keine signifikanten Verschiebungen
                festgestellt.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {(
                notableChanges.data as {
                  date: string;
                  change: number;
                  description: string;
                }[]
              ).map((nc, i) => {
                const category = splitCategory(nc.description);
                return (
                  <div
                    key={i}
                    className="bg-card flex items-start gap-3 rounded-xl border p-3"
                  >
                    <div className="text-muted-foreground mt-0.5 w-16 shrink-0 text-xs font-medium">
                      <div>
                        {isToday(nc.date)
                          ? "Heute"
                          : formatDate(nc.date, timezone)}
                      </div>
                      <div className="text-[10px] font-normal">
                        im Wochenvergleich
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {category && (
                          <span
                            className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px]"
                            title={`Kategorie: ${category.label}`}
                            aria-label={`Kategorie: ${category.label}`}
                          >
                            <span aria-hidden="true">
                              <Glyph emoji={category.emoji} />
                            </span>{" "}
                            {category.label}
                          </span>
                        )}
                        <p className="text-sm">
                          {category ? category.text : nc.description}
                        </p>
                      </div>
                      <p
                        className={cn(
                          "text-xs font-medium",
                          nc.change > 0 ? "text-good" : "text-concern",
                        )}
                        title="Prozentuale Veränderung im Wochenvergleich (aktueller 7-Tage-Schnitt gegenüber vorherigem 7-Tage-Schnitt)."
                      >
                        {fmtDelta(nc.change, 1)} % ggü. Vorwoche
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ---- Correlation Insights ---- */}
        {days >= 28 && (
          <div>
            <SectionHeader
              title="Korrelations-Insights"
              info="Zeigt, welche Kennzahlen sich gleichläufig (positives r) oder gegenläufig (negatives r) entwickeln. Methode: Pearson-Korrelationskoeffizient zwischen Kennzahlenpaaren über den gewählten Zeitraum. Starke Korrelationen (|r| > 0,5) deuten auf bedeutsame Zusammenhänge hin. Korrelation ≠ Kausalität, aber konsistente Muster liefern nützliche Hinweise. Quelle: Cohen J (1988), Statistical Power Analysis."
              className="mb-3"
            />
            {correlations.isLoading ? (
              <div className="grid-wide">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="bg-card h-20 animate-pulse rounded-xl border"
                  />
                ))}
              </div>
            ) : topCorrelations.length === 0 ? (
              <div className="bg-card rounded-xl border p-4">
                <p className="text-muted-foreground text-sm">
                  Noch keine statistisch signifikanten Korrelationen (p &lt;
                  0,05). Mit mehr Daten werden sich Zusammenhänge zeigen, sobald
                  sich Muster abzeichnen.
                </p>
              </div>
            ) : (
              <div className="grid-wide">
                {topCorrelations.map((c, i) => (
                  <div
                    key={i}
                    className={cn(
                      "rounded-xl border p-4",
                      strengthColor(c.strength),
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">
                        {prettyMetric(c.metricA)} {prettyMetric(c.metricB)}
                      </p>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-medium",
                          c.strength === "strong"
                            ? "bg-good/20 text-good"
                            : c.strength === "moderate"
                              ? "bg-caution/20 text-caution"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {STRENGTH_LABELS[c.strength] ?? c.strength}
                      </span>
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">
                      r = {fmtNum(c.rValue, 2)} ·{" "}
                      {CORRELATION_DIRECTION_LABELS[c.direction] ?? c.direction}{" "}
                      · n={c.sampleSize}
                    </p>
                    {c.insight && (
                      <p className="text-foreground mt-1 text-xs">
                        {c.insight}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Summary Card component
// ---------------------------------------------------------------------------

function SummaryCard({
  label,
  value,
  suffix,
  trend,
  color,
}: {
  label: string;
  value: string;
  suffix?: string;
  trend?: { direction: string } | null;
  color: string;
}) {
  return (
    <div className="bg-card rounded-xl border p-4 text-center">
      <div className="flex items-center justify-center gap-1">
        <p className="text-2xl font-bold">
          {value}
          {suffix && (
            <span className="text-muted-foreground text-sm font-normal">
              {" "}
              {suffix}
            </span>
          )}
        </p>
        {trend && (
          <span className={cn("text-lg", directionColor(trend.direction))}>
            {directionArrow(trend.direction)}
          </span>
        )}
      </div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <div
        className="mx-auto mt-2 h-0.5 w-8 rounded"
        style={{ backgroundColor: color }}
      />
    </div>
  );
}
