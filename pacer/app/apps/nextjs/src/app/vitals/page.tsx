"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@acme/ui";

import { PageShell } from "~/components/page-shell";
import { RangeBar } from "~/components/range-bar";
import { UI_LOCALE, useUserTimezone } from "~/lib/format-date";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { DateRangeSelector } from "../_components/date-range-selector";
import { SectionHeader } from "../_components/info-button";
import { IngressLink as Link } from "../_components/ingress-link";
import { PopulationCompare } from "../_components/population-compare";

/* ─────────────── status config ─────────────── */

type StatusConfig = Record<
  string,
  { icon: string; label: string; cls: string; desc: string }
>;

const SPO2_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Normal",
    cls: "text-good",
    desc: "SpO2 liegt im Normalbereich (≥95 %). Ausreichende Sauerstoffsättigung.",
  },
  low: {
    icon: "⚠️",
    label: "Niedrig",
    cls: "text-caution",
    desc: "SpO2 liegt bei 90–94 % nach absolutem klinischem Grenzwert — unabhängig von deinem persönlichen Mittel. Kann auf Höhenluft, eine leichte Erkrankung oder Übertraining hindeuten.",
  },
  critical: {
    icon: "🚨",
    label: "Kritisch",
    cls: "text-concern",
    desc: "SpO2 liegt unter 90 % nach absolutem klinischem Grenzwert. Bei anhaltenden Werten ärztlichen Rat einholen.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine SpO2-Daten verfügbar.",
  },
};

const RR_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Normal",
    cls: "text-good",
    desc: "Atemfrequenz liegt nahe deinem Mittel. Gutes Erholungszeichen.",
  },
  elevated: {
    icon: "⚠️",
    label: "Erhöht",
    cls: "text-caution",
    desc: "Atemfrequenz liegt 3-7 % über deinem Mittel. Kann auf Stress oder eine beginnende Erkrankung hindeuten.",
  },
  high: {
    icon: "🔴",
    label: "Hoch",
    cls: "text-concern",
    desc: "Atemfrequenz liegt >7 % über deinem Mittel. Starkes Signal für Erkrankung/Übertraining.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine Atemfrequenz-Daten verfügbar.",
  },
};

const TEMP_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Normal",
    cls: "text-good",
    desc: "Hauttemperatur liegt innerhalb von ±0,3 °C um dein Mittel.",
  },
  elevated: {
    icon: "⚠️",
    label: "Erhöht",
    cls: "text-caution",
    desc: "Abweichung der Hauttemperatur 0,3-0,8 °C. Kann auf eine beginnende Erkrankung oder hormonelle Schwankung hindeuten.",
  },
  high: {
    icon: "🔴",
    label: "Hoch",
    cls: "text-concern",
    desc: "Abweichung der Hauttemperatur >0,8 °C über deinem Mittel. Starkes Krankheitssignal.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine Hauttemperatur-Daten verfügbar.",
  },
};

const RHR_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Normal",
    cls: "text-good",
    desc: "Ruhepuls liegt auf oder unter deinem 30-Tage-Mittel.",
  },
  elevated: {
    icon: "⚠️",
    label: "Erhöht",
    cls: "text-caution",
    desc: "Ruhepuls liegt 3-7 % über deinem Mittel. Erholung und Krankheitszeichen im Blick behalten.",
  },
  high: {
    icon: "🔴",
    label: "Hoch",
    cls: "text-concern",
    desc: "Ruhepuls liegt >7 % über deinem Mittel. Erwäge Ruhe oder ein lockeres Training.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine Ruhepuls-Daten verfügbar.",
  },
};

const BODY_BATTERY_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Aufgeladen",
    cls: "text-good",
    desc: "Der tägliche Body-Battery-Höchstwert liegt nahe oder über deinem 30-Tage-Mittel.",
  },
  low: {
    icon: "⚠️",
    label: "Niedrig",
    cls: "text-caution",
    desc: "Täglicher Höchstwert liegt 3-7 % unter deinem Mittel. Die Erholung könnte hinterherhinken.",
  },
  depleted: {
    icon: "🔴",
    label: "Erschöpft",
    cls: "text-concern",
    desc: "Täglicher Höchstwert liegt >7 % unter deinem Mittel. Priorisiere Erholung.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine Body-Battery-Daten verfügbar.",
  },
};

const STRESS_STATUS: StatusConfig = {
  normal: {
    icon: "✅",
    label: "Niedrig",
    cls: "text-good",
    desc: "Stresswert liegt auf oder unter deinem 30-Tage-Mittel.",
  },
  elevated: {
    icon: "⚠️",
    label: "Erhöht",
    cls: "text-caution",
    desc: "Stress liegt 3-7 % über deinem Mittel. Die Erholungslast steigt.",
  },
  high: {
    icon: "🔴",
    label: "Hoch",
    cls: "text-concern",
    desc: "Stress liegt >7 % über deinem Mittel. Erwäge, den Trainingsumfang zu reduzieren.",
  },
  no_data: {
    icon: "📊",
    label: "Keine Daten",
    cls: "text-muted-foreground",
    desc: "Noch keine Stresswert-Daten verfügbar.",
  },
};

/* ─────────────── helpers ─────────────── */

type TrendPoint = { date: string; value: number };
type VitalMetric = {
  daily: TrendPoint[];
  rolling7d: TrendPoint[];
  baseline: number | null;
  latest: number | null;
  status: string;
  deviation: number | null;
  daysWithData: number;
  baselineDays: number;
};

type Preference = "higher" | "lower";

const COMPACT_UNITS = new Set(["%", "°C"]);

function formatDate(d: string) {
  // Note: chart axis labels — noon-UTC anchor is acceptable here since
  // we only render month/day on the axis, not the full timestamp.
  return new Date(d + "T12:00:00Z").toLocaleDateString(UI_LOCALE, {
    month: "short",
    day: "numeric",
  });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** One decimal only where there is one: 53 bpm, 13,8 /min. */
function formatNumber(value: number): string {
  const rounded = round1(value);
  return fmtNum(rounded, Number.isInteger(rounded) ? 0 : 1);
}

function formatWithUnit(value: number, unit?: string): string {
  const formatted = formatNumber(value);
  if (!unit) return formatted;
  return COMPACT_UNITS.has(unit)
    ? `${formatted}${unit}`
    : `${formatted} ${unit}`;
}

function formatDeviation(
  value: number | null,
  unit: "%" | "°C",
): string | null {
  if (value === null) return null;
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatNumber(value)}${unit}`;
}

function deviationClass(
  deviation: number | null,
  preference: Preference | null,
): string | undefined {
  if (deviation === null || preference === null) return undefined;

  if (preference === "higher") {
    if (deviation < -7) return "text-concern";
    if (deviation < -3) return "text-caution";
    if (deviation > 3) return "text-good";
    return undefined;
  }

  if (deviation > 7) return "text-concern";
  if (deviation > 3) return "text-caution";
  if (deviation < -3) return "text-good";
  return undefined;
}

function baselineSubtext(metric: VitalMetric): string | undefined {
  if (metric.baseline !== null || metric.baselineDays >= 30) return undefined;
  return `Normbereich wird noch aufgebaut (${metric.baselineDays} Tage)`;
}

function VitalMetricSection({
  title,
  info,
  metric,
  statusConfig,
  unit,
  chartName,
  emptyMessage,
  preference,
  latestLabel = "Aktuell",
  deviationUnit = "%",
  yDomain,
  referenceLines = [],
}: {
  title: string;
  info: string;
  metric: VitalMetric | undefined;
  statusConfig: StatusConfig;
  unit?: string;
  chartName: string;
  emptyMessage: string;
  preference: Preference | null;
  latestLabel?: string;
  deviationUnit?: "%" | "°C";
  yDomain?: [number, number];
  referenceLines?: { y: number; label: string; color: string }[];
}) {
  const status = metric ? statusConfig[metric.status] : undefined;
  // One series colour for every vital: the status word says how the value
  // is doing, so the line does not have to — and must not contradict it.
  const color = "var(--chart-1)";

  // The normal range of the selected period, for the range bar: mean ± one
  // standard deviation of the daily values.
  const values = metric?.daily.map((d) => d.value) ?? [];
  const mean = values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  const sd = Math.sqrt(
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length || 1),
  );

  return (
    <section className="panel">
      <div className="px-5 pt-5">
        <SectionHeader title={title} info={info} />
      </div>

      {metric && status && metric.latest != null && (
        <div className="grid gap-x-8 gap-y-3 px-5 pt-3 sm:grid-cols-2 sm:items-center">
          <div>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="value text-2xl">
                {formatWithUnit(metric.latest, unit)}
              </span>
              <span className={cn("text-sm font-medium", status.cls)}>
                {status.label}
              </span>
              <span className="caption">{latestLabel}</span>
            </p>
            <p className="caption mt-0.5 max-w-[60ch] text-pretty">
              {status.desc}
            </p>
          </div>
          <div>
            <RangeBar
              value={metric.latest}
              min={Math.min(metric.latest, ...values)}
              max={Math.max(metric.latest, ...values)}
              range={
                values.length >= 7 ? { low: mean - sd, high: mean + sd } : null
              }
              label={`${title}: ${formatWithUnit(metric.latest, unit)}${values.length >= 7 ? `, Normbereich ${formatNumber(mean - sd)} bis ${formatWithUnit(mean + sd, unit)}` : ""}`}
            />
            <p className="caption flex justify-between gap-3 tabular-nums">
              <span>
                {values.length >= 7
                  ? `Normbereich ${formatNumber(mean - sd)}–${formatWithUnit(mean + sd, unit)}`
                  : (baselineSubtext(metric) ?? "Normbereich wird aufgebaut")}
              </span>
              <span className={deviationClass(metric.deviation, preference)}>
                {formatDeviation(metric.deviation, deviationUnit)}
              </span>
            </p>
          </div>
        </div>
      )}

      {metric && metric.daily.length > 0 ? (
        <div className="px-3 pt-4 pb-4">
          <ResponsiveContainer width="100%" height={180}>
            <ComposedChart
              data={metric.daily.map((d, i) => ({
                date: d.date,
                value: round1(d.value),
                avg: metric.rolling7d[i]?.value,
              }))}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border)"
                vertical={false}
              />
              <XAxis
                dataKey="date"
                tickFormatter={formatDate}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
              />
              <YAxis
                domain={yDomain ?? ["auto", "auto"]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                width={35}
              />
              <Tooltip
                labelFormatter={(label: unknown) => formatDate(String(label))}
                formatter={(v: unknown) => [
                  formatWithUnit(Number(v), unit),
                  "",
                ]}
                contentStyle={{
                  background: "var(--popover)",
                  color: "var(--popover-foreground)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
              />
              {referenceLines.map((line) => (
                <ReferenceLine
                  key={`${line.y}-${line.label}`}
                  y={line.y}
                  stroke={line.color}
                  strokeDasharray="2 2"
                  label={{ value: line.label, fill: line.color, fontSize: 10 }}
                />
              ))}
              <Area
                isAnimationActive={false}
                dataKey="value"
                fill={color}
                fillOpacity={0.15}
                stroke="none"
              />
              <Line
                dataKey="value"
                stroke={color}
                strokeWidth={1.5}
                dot={{ r: 2, fill: color }}
                name={chartName}
              />
              <Line
                dataKey="avg"
                stroke="var(--muted-foreground)"
                strokeWidth={1.5}
                strokeDasharray="4 2"
                dot={false}
                name="7-Tage-Ø"
              />
            </ComposedChart>
          </ResponsiveContainer>
          <p className="text-muted-foreground mt-1 text-center text-[10px]">
            {metric.daysWithData} Tage mit Daten · gestrichelt: 7-Tage-Ø
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground px-5 py-5 text-sm">
          {emptyMessage}
        </p>
      )}
    </section>
  );
}

/* ─────────────── main page ─────────────── */

export default function VitalsPage() {
  const [days, setDays] = useState(30);
  const trpc = useTRPC();
  const timezone = useUserTimezone();

  const { data, isLoading } = useQuery(
    trpc.vitals.getTrends.queryOptions({ days }),
  );

  return (
    <PageShell density="data">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="page-title">Vitalwerte</h1>
            <p className="text-muted-foreground text-xs">
              Blutsauerstoff, Atmung, Temperatur, Herzfrequenz, Body Battery,
              Stress und Körperzusammensetzung — die wichtigsten
              Erholungs-Biomarker von Garmin.
            </p>
          </div>
          <Link
            href="/hrv"
            className="text-primary hover:bg-accent mt-1 rounded-md border px-2 py-1 text-xs whitespace-nowrap"
          >
            HRV
          </Link>
        </div>

        <DateRangeSelector
          value={days}
          onChange={setDays}
          presets={[
            { label: "7d", days: 7 },
            { label: "14d", days: 14 },
            { label: "30d", days: 30 },
            { label: "90d", days: 90 },
          ]}
        />

        {isLoading && (
          <div className="text-muted-foreground py-12 text-center text-sm">
            Vitaldaten werden geladen …
          </div>
        )}

        {!isLoading && data && (
          <>
            <VitalMetricSection
              title="Blutsauerstoff (SpO2)"
              info="Pulsoximeter-Messung von deinem Garmin. Normalbereich ist 95-100 %. Werte unter deinem Mittel können auf Höhenluft, eine beginnende Erkrankung, Schlafapnoe oder Übertraining hindeuten."
              metric={data.spo2}
              statusConfig={SPO2_STATUS}
              unit="%"
              chartName="SpO2"
              emptyMessage="Keine SpO2-Daten in diesem Zeitraum. Stelle sicher, dass Pulsoximetrie auf deinem Garmin aktiviert ist."
              preference="higher"
              yDomain={[88, 100]}
              referenceLines={[
                { y: 95, label: "95 %", color: "var(--concern)" },
              ]}
            />

            <VitalMetricSection
              title="Ruhepuls"
              info="Niedrigster von Garmin gemessener Ruhepuls. Niedrigere Werte gegenüber deinem 30-Tage-Mittel deuten meist auf bessere Erholung hin; anhaltend erhöhte Werte können Ermüdung, Hitzestress, Alkohol oder eine beginnende Erkrankung signalisieren."
              metric={data.restingHr}
              statusConfig={RHR_STATUS}
              unit="bpm"
              chartName="RHR"
              emptyMessage="Keine Ruhepuls-Daten in diesem Zeitraum."
              preference="lower"
            />

            <PopulationCompare metric="restingHr" />

            <VitalMetricSection
              title="Body Battery"
              info="Garmin Body Battery schätzt die verfügbare Energie aus Herzfrequenzvariabilität, Stress und Schlaf. Diese Karte nutzt den täglichen Höchstwert auf einer Skala von 0-100. Höher ist besser."
              metric={data.bodyBattery}
              statusConfig={BODY_BATTERY_STATUS}
              chartName="Body Battery"
              emptyMessage="Keine Body-Battery-Daten in diesem Zeitraum."
              preference="higher"
              latestLabel="Tageshöchstwert"
              yDomain={[0, 100]}
            />

            <VitalMetricSection
              title="Stress"
              info="Garmins ganztägiger Stresswert schätzt die sympathische Belastung anhand der HRV. Niedrigerer Stress gegenüber deinem 30-Tage-Mittel ist besser; anhaltend erhöhte Werte können die Erholungsfähigkeit verringern."
              metric={data.stress}
              statusConfig={STRESS_STATUS}
              chartName="Stress"
              emptyMessage="Keine Stresswert-Daten in diesem Zeitraum."
              preference="lower"
              yDomain={[0, 100]}
            />

            <VitalMetricSection
              title="Atemfrequenz"
              info="Durchschnittliche Atemfrequenz während des Schlafs (Atemzüge pro Minute). Normal: 12-20 Atemzüge/min. Eine erhöhte Atemfrequenz (>2 Atemzüge/min über deinem Mittel) kann früh auf eine Erkrankung, Übertraining oder Stress hinweisen."
              metric={data.respirationRate}
              statusConfig={RR_STATUS}
              unit="/min"
              chartName="RR"
              emptyMessage="Keine Atemfrequenz-Daten in diesem Zeitraum."
              preference="lower"
            />

            <VitalMetricSection
              title="Hauttemperatur"
              info="Abweichung der Handgelenk-Hauttemperatur von deinem persönlichen Mittel. Eine erhöhte Hauttemperatur (+0,5 °C oder mehr) kann eine beginnende Erkrankung ankündigen. Auch hormonelle Zyklen können regelmäßige Schwankungen verursachen."
              metric={data.skinTemp}
              statusConfig={TEMP_STATUS}
              unit="°C"
              chartName="Skin Temp"
              emptyMessage="Keine Hauttemperatur-Daten in diesem Zeitraum."
              preference={null}
              deviationUnit="°C"
            />
          </>
        )}
      </div>
    </PageShell>
  );
}
