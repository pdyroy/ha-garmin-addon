"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { IngressLink as Link } from "~/app/_components/ingress-link";
import { PageShell } from "~/components/page-shell";
import { RangeBar } from "~/components/range-bar";
import { Segmented } from "~/components/segmented";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtClock, fmtDelta, fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { effortLabel } from "../activities/[id]/run-analysis";

// ---------------------------------------------------------------------------
// Laufen — running over time
// ---------------------------------------------------------------------------
//
// The single run is analysed on its own page. This one answers the questions
// that only a series of runs can: is the week normal, is the same pace
// getting cheaper, and what are the fastest efforts on record.

const km = (meters: number, digits = 1) => fmtNum(meters / 1000, digits);

/** The middle half of a series — its normal range when there is no baseline. */
function quartiles(values: number[]): { low: number; high: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.round(p * (sorted.length - 1))] ?? 0;
  return { low: at(0.25), high: at(0.75) };
}

const WEEKDAYS = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

/**
 * One line of the week's findings: a value, its normal range in figures, the
 * range bar, and a word when the value is outside — neither side is judged,
 * a big week is as much worth noticing as a small one.
 */
function FindingRow({
  label,
  note,
  value,
  unit,
  digits,
  range,
  scale,
}: {
  label: string;
  note?: string;
  value: number;
  unit: string;
  digits: number;
  range: { low: number; high: number };
  scale: [number, number];
}) {
  const flag =
    value < range.low ? "unter Norm" : value > range.high ? "über Norm" : null;
  const rangeText = `${fmtNum(range.low, digits)}–${fmtNum(range.high, digits)}`;
  return (
    <tr>
      <th
        scope="row"
        className="w-[7.5rem] py-2.5 pl-5 text-left font-normal sm:w-64"
      >
        {label}
        {note && <span className="caption block">{note}</span>}
      </th>
      <td className="w-[6.5rem] px-3 py-2.5 text-right sm:w-36">
        <span className="value">{fmtNum(value, digits)}</span>
        <span className="text-muted-foreground ml-1 text-xs">{unit}</span>
        {flag && <span className="text-caution block text-xs">{flag}</span>}
      </td>
      <td className="text-muted-foreground hidden w-28 px-3 py-2.5 text-right whitespace-nowrap tabular-nums sm:table-cell">
        {rangeText}
      </td>
      <td className="py-2.5 pr-5">
        <RangeBar
          value={value}
          min={Math.min(scale[0], value)}
          max={Math.max(scale[1], value)}
          range={range}
          tone={flag ? "caution" : undefined}
          label={`${label} ${fmtNum(value, digits)} ${unit}, Normbereich ${rangeText}${flag ? `, ${flag}` : ""}`}
        />
        <span className="caption block text-right tabular-nums sm:hidden">
          {rangeText}
        </span>
      </td>
    </tr>
  );
}

/** Rows of the run table before "show all". */
const RUNS_SHOWN = 12;

export default function RunsPage() {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const [weeks, setWeeks] = useState(12);
  const [showAll, setShowAll] = useState(false);
  const { data, isLoading } = useQuery(
    trpc.activity.runOverview.queryOptions({ weeks }),
  );

  const day = (date: Date | string, options: Intl.DateTimeFormatOptions) =>
    formatDateInTz(date, timezone, options);

  const thisWeek = data?.weeks.at(-1);
  const efficiencies = (data?.runs ?? []).flatMap((r) =>
    r.efficiency != null ? [r.efficiency] : [],
  );
  const lastRun = data?.runs.find((r) => r.efficiency != null);
  // Oldest first for the trend line.
  const trend = [...(data?.runs ?? [])]
    .filter((r) => r.efficiency != null)
    .reverse();

  return (
    <PageShell
      density="data"
      title="Laufen"
      description="Umfang, Effizienz und Bestzeiten über die Zeit. Die Analyse eines einzelnen Laufs steht auf seiner eigenen Seite."
      actions={
        <Segmented
          label="Zeitraum"
          value={weeks}
          onChange={setWeeks}
          options={[
            { value: 12, label: "12 Wo." },
            { value: 26, label: "26 Wo." },
            { value: 52, label: "1 Jahr" },
          ]}
        />
      }
    >
      {isLoading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="panel bg-muted h-40 animate-pulse" />
          <div className="panel bg-muted h-64 animate-pulse" />
        </div>
      ) : !data || data.runs.length === 0 ? (
        <section className="panel p-5">
          <h2 className="font-medium">Keine Läufe in diesem Zeitraum</h2>
          <p className="text-muted-foreground mt-1 max-w-[60ch] text-sm text-pretty">
            Sobald Garmin einen Lauf synchronisiert hat, erscheinen hier
            Wochenumfang, Effizienz und deine Bestzeiten. Wähle oben einen
            längeren Zeitraum, falls der letzte Lauf weiter zurückliegt.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {/* The running week, against the same point in the weeks before */}
          <section className="panel" aria-labelledby="week-title">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-5 pt-5">
              <h2 id="week-title" className="text-sm font-medium">
                Laufende Woche, Stand {WEEKDAYS[data.weekday]}
              </h2>
              <p className="caption">
                Normbereich: die vier Wochen davor bis zum selben Wochentag
              </p>
            </div>
            <table className="mt-2 w-full table-fixed text-sm">
              <tbody className="divide-y">
                {thisWeek && (
                  <>
                    <FindingRow
                      label="Umfang"
                      note={`${thisWeek.runs} ${thisWeek.runs === 1 ? "Lauf" : "Läufe"}`}
                      value={thisWeek.distanceMeters / 1000}
                      unit="km"
                      digits={1}
                      range={{
                        low: data.weekToDate.distance.min / 1000,
                        high: data.weekToDate.distance.max / 1000,
                      }}
                      scale={[
                        0,
                        Math.max(...data.weeks.map((w) => w.distanceMeters)) /
                          1000,
                      ]}
                    />
                    <FindingRow
                      label="Längster Lauf"
                      value={thisWeek.longestMeters / 1000}
                      unit="km"
                      digits={1}
                      range={{
                        low: data.weekToDate.longest.min / 1000,
                        high: data.weekToDate.longest.max / 1000,
                      }}
                      scale={[
                        0,
                        Math.max(...data.weeks.map((w) => w.longestMeters)) /
                          1000,
                      ]}
                    />
                  </>
                )}
                {lastRun?.efficiency != null && efficiencies.length >= 5 && (
                  <FindingRow
                    label="Aerobe Effizienz"
                    note={`letzter Lauf, ${day(lastRun.startedAt, { day: "numeric", month: "short" })} · Norm: mittlere Hälfte des Zeitraums`}
                    value={lastRun.efficiency}
                    unit="m/Schlag"
                    digits={2}
                    range={quartiles(efficiencies)}
                    scale={[
                      Math.min(...efficiencies),
                      Math.max(...efficiencies),
                    ]}
                  />
                )}
              </tbody>
            </table>
            <p className="caption border-t px-5 py-3">
              Aerobe Effizienz: Meter pro Herzschlag (Tempo geteilt durch Puls).
              Steigt sie bei gleichem Gelände, wird dasselbe Tempo günstiger.
            </p>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Weekly distance -------------------------------------------- */}
            <section className="panel p-5">
              <h2 className="text-sm font-medium">Kilometer pro Woche</h2>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.weeks.map((w) => ({
                      ...w,
                      km: w.distanceMeters / 1000,
                    }))}
                    margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="weekStart"
                      tickFormatter={(v: string) =>
                        day(v, { day: "numeric", month: "numeric" })
                      }
                      tick={{ fontSize: 10 }}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis width={28} tick={{ fontSize: 10 }} />
                    <Tooltip
                      cursor={{ fill: "var(--muted)" }}
                      labelFormatter={(v) =>
                        typeof v === "string"
                          ? `Woche ab ${day(v, { day: "numeric", month: "long" })}`
                          : ""
                      }
                      formatter={(v, _name, item) => {
                        const week =
                          item.payload as (typeof data.weeks)[number];
                        return [
                          `${typeof v === "number" ? fmtNum(v, 1) : "—"} km · ${week.runs} Läufe · längster ${km(week.longestMeters)} km`,
                          "",
                        ];
                      }}
                      separator=""
                    />
                    <Bar
                      dataKey="km"
                      fill="var(--chart-1)"
                      radius={[2, 2, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Efficiency trend ------------------------------------------- */}
            <section className="panel p-5">
              <h2 className="text-sm font-medium">Aerobe Effizienz je Lauf</h2>
              <p className="caption mt-0.5">
                Meter pro Herzschlag · gestrichelt: Median des Zeitraums
              </p>
              <div className="mt-4 h-[12.75rem]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={trend}
                    margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="day"
                      tickFormatter={(v: string) =>
                        day(v, { day: "numeric", month: "numeric" })
                      }
                      tick={{ fontSize: 10 }}
                      minTickGap={32}
                    />
                    <YAxis
                      width={36}
                      tick={{ fontSize: 10 }}
                      domain={["dataMin - 0.05", "dataMax + 0.05"]}
                      tickFormatter={(v: number) => fmtNum(v, 2)}
                    />
                    <Tooltip
                      labelFormatter={(v) =>
                        typeof v === "string"
                          ? day(v, {
                              weekday: "short",
                              day: "numeric",
                              month: "long",
                            })
                          : ""
                      }
                      formatter={(v, _name, item) => {
                        const run = item.payload as (typeof trend)[number];
                        return [
                          `${typeof v === "number" ? fmtNum(v, 2) : "—"} m/Schlag · ${km(run.distanceMeters)} km in ${fmtClock(run.paceSecPerKm)} /km bei ${run.avgHr ?? "—"} bpm`,
                          "",
                        ];
                      }}
                      separator=""
                    />
                    {data.medianEfficiency != null && (
                      <ReferenceLine
                        y={data.medianEfficiency}
                        stroke="var(--muted-foreground)"
                        strokeDasharray="4 3"
                      />
                    )}
                    {/* One dot per run: runs are separate measurements, and a
                        curve through them would invent the days in between. */}
                    <Line
                      dataKey="efficiency"
                      stroke="none"
                      dot={{ r: 3, fill: "var(--chart-1)", stroke: "none" }}
                      activeDot={{ r: 5 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Records ------------------------------------------------------ */}
          {data.records.length > 0 && (
            <section className="panel">
              <div className="px-5 pt-5">
                <h2 className="text-sm font-medium">Bestzeiten</h2>
                <p className="caption mt-0.5">
                  Schnellster Abschnitt über jede Distanz, aus den Runden aller
                  Läufe — auf den Kilometer genau
                </p>
              </div>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[30rem] text-sm">
                  <thead>
                    <tr className="caption border-b text-right">
                      <th className="py-2 pl-5 text-left font-normal">
                        Distanz
                      </th>
                      <th className="px-3 py-2 font-normal">Bestzeit</th>
                      <th className="px-3 py-2 font-normal">Pace</th>
                      <th className="px-3 py-2 text-left font-normal">Lauf</th>
                      <th className="py-2 pr-5 pl-3 font-normal">
                        Im Zeitraum
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.records.map((record) => {
                      const best = record.allTime!;
                      const gap = record.recent
                        ? record.recent.seconds - best.seconds
                        : null;
                      return (
                        <tr
                          key={record.distanceM}
                          className="text-right tabular-nums"
                        >
                          <th
                            scope="row"
                            className="py-2.5 pl-5 text-left font-normal"
                          >
                            {effortLabel(record.distanceM)}
                          </th>
                          <td className="value px-3 py-2.5">
                            {fmtClock(best.seconds)}
                          </td>
                          <td className="text-muted-foreground px-3 py-2.5 whitespace-nowrap">
                            {fmtClock(best.seconds / (record.distanceM / 1000))}{" "}
                            /km
                          </td>
                          <td className="px-3 py-2.5 text-left whitespace-nowrap">
                            <Link
                              href={`/activities/${best.id}`}
                              className="text-primary hover:underline"
                            >
                              {day(best.day, {
                                day: "numeric",
                                month: "short",
                                year: "2-digit",
                              })}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-5 pl-3 whitespace-nowrap">
                            {record.recent == null ? (
                              <span className="text-muted-foreground">—</span>
                            ) : gap != null && gap < 0.5 ? (
                              <span className="text-muted-foreground">
                                ist die Bestzeit
                              </span>
                            ) : (
                              <>
                                {fmtClock(record.recent.seconds)}{" "}
                                <span className="text-muted-foreground">
                                  ({fmtDelta(gap, 0)} s)
                                </span>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Runs --------------------------------------------------------- */}
          <section className="panel">
            <h2 className="px-5 pt-5 text-sm font-medium">Läufe im Zeitraum</h2>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[30rem] text-sm">
                <thead>
                  <tr className="caption border-b text-right">
                    <th className="py-2 pl-5 text-left font-normal">Datum</th>
                    <th className="px-3 py-2 font-normal">Distanz</th>
                    <th className="px-3 py-2 font-normal">Zeit</th>
                    <th className="px-3 py-2 font-normal">Pace</th>
                    <th className="px-3 py-2 font-normal">Puls</th>
                    <th className="py-2 pr-5 pl-3 font-normal">Effizienz</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(showAll ? data.runs : data.runs.slice(0, RUNS_SHOWN)).map(
                    (run) => (
                      <tr key={run.id} className="text-right tabular-nums">
                        <th
                          scope="row"
                          className="py-2.5 pl-5 text-left font-normal whitespace-nowrap"
                        >
                          <Link
                            href={`/activities/${run.id}`}
                            className="text-primary hover:underline"
                          >
                            {day(run.startedAt, {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                            })}
                          </Link>
                        </th>
                        <td className="value px-3 py-2.5 whitespace-nowrap">
                          {km(run.distanceMeters)} km
                        </td>
                        <td className="px-3 py-2.5">{fmtClock(run.seconds)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {fmtClock(run.paceSecPerKm)} /km
                        </td>
                        <td className="px-3 py-2.5">{run.avgHr ?? "—"}</td>
                        <td className="py-2.5 pr-5 pl-3">
                          {run.efficiency != null
                            ? fmtNum(run.efficiency, 2)
                            : "—"}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
            {!showAll && data.runs.length > RUNS_SHOWN && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="text-primary hover:bg-accent/60 focus-visible:bg-accent/60 min-h-11 w-full border-t px-5 text-left text-sm outline-none"
              >
                Alle {data.runs.length} Läufe zeigen
              </button>
            )}
          </section>
        </div>
      )}
    </PageShell>
  );
}
