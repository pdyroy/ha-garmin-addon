"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, TriangleAlert, Trophy } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { PATTERN_LABELS } from "@acme/engine";
import { cn } from "@acme/ui";

import { Segmented } from "~/components/segmented";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtInt, fmtKg } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { recordText, setCount } from "./log";

/**
 * The log looked back on: which movement patterns the week actually loaded,
 * how the volume is moving, the records set along the way, and every session.
 */
export function StrengthHistory({
  onOpenDay,
  onOpenExercise,
}: {
  onOpenDay: (date: string) => void;
  onOpenExercise: (exerciseId: string) => void;
}) {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const [windowDays, setWindowDays] = useState(7);

  const overview = useQuery(trpc.strength.overview.queryOptions());
  const coverage = useQuery(
    trpc.strength.coverage.queryOptions({ windowDays, staleAfterDays: 10 }),
  );

  const day = (date: string, options: Intl.DateTimeFormatOptions) =>
    formatDateInTz(date, timezone, options);

  if (overview.isLoading) {
    return (
      <div className="panel bg-muted h-64 animate-pulse" aria-busy="true" />
    );
  }
  const data = overview.data;
  if (!data || data.totalSessions === 0) {
    return (
      <section className="panel p-5">
        <h2 className="font-medium">Noch kein Verlauf</h2>
        <p className="text-muted-foreground mt-1 max-w-[60ch] text-sm text-pretty">
          Sobald die erste Einheit im Log steht, erscheinen hier Wochenvolumen,
          Rekorde und die Abdeckung der neun Bewegungsmuster.
        </p>
      </section>
    );
  }

  const cov = coverage.data;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Weekly volume ---------------------------------------------------- */}
        <section className="panel p-5">
          <h2 className="text-sm font-medium">Sätze pro Woche</h2>
          <p className="caption mt-0.5">Letzte zwölf Wochen</p>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.weeks}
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
                />
                <YAxis
                  width={28}
                  tick={{ fontSize: 10 }}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--muted)" }}
                  labelFormatter={(v) =>
                    typeof v === "string"
                      ? `Woche ab ${day(v, { day: "numeric", month: "long" })}`
                      : ""
                  }
                  formatter={(v, _name, item) => {
                    const week = item.payload as (typeof data.weeks)[number];
                    return [
                      `${setCount(Number(v))} · ${week.sessions} Einheiten · ${fmtInt(week.volumeKg)} kg`,
                      "",
                    ];
                  }}
                  separator=""
                />
                <Bar
                  dataKey="sets"
                  fill="var(--chart-1)"
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Records ---------------------------------------------------------- */}
        <section className="panel">
          <h2 className="px-5 pt-5 text-sm font-medium">Letzte Rekorde</h2>
          {data.records.length === 0 ? (
            <p className="text-muted-foreground p-5 text-sm text-pretty">
              Noch keine. Ein Rekord zählt ab der zweiten Einheit einer Übung —
              die erste setzt nur die Marke.
            </p>
          ) : (
            <ul className="mt-2 divide-y">
              {data.records.slice(0, 6).map((record) => (
                <li key={`${record.date}-${record.exerciseId}`}>
                  <button
                    type="button"
                    onClick={() => onOpenExercise(record.exerciseId)}
                    className="hover:bg-accent/60 focus-visible:bg-accent/60 flex w-full items-center gap-3 px-5 py-2.5 text-left outline-none"
                  >
                    <Trophy className="text-good size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {record.name}
                      </span>
                      <span className="caption block">
                        {recordText(record.kinds)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="value block text-sm">
                        {record.topWeightKg != null
                          ? `${fmtKg(record.topWeightKg)} kg`
                          : `${record.topReps} Wdh.`}
                      </span>
                      <span className="caption block">
                        {day(record.date, { day: "numeric", month: "short" })}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Pattern coverage ------------------------------------------------- */}
      <section className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium">Bewegungsmuster</h2>
            <p className="caption mt-0.5">
              {cov
                ? `${cov.coveredCount} von 9 belastet · ${cov.trainingDays} Trainingstage`
                : "lädt…"}
            </p>
          </div>
          <Segmented
            label="Zeitfenster"
            value={windowDays}
            onChange={setWindowDays}
            options={[
              { value: 7, label: "7 Tage" },
              { value: 14, label: "14 Tage" },
            ]}
          />
        </div>
        {cov && (
          <>
            <ul className="mt-4 grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {cov.patterns.map((p) => (
                <li
                  key={p.pattern}
                  className="flex items-center gap-2.5 border-b py-2.5 text-sm"
                >
                  {p.stale ? (
                    <TriangleAlert
                      className="text-caution size-4 shrink-0"
                      aria-hidden
                    />
                  ) : p.covered ? (
                    <CircleCheck
                      className="text-good size-4 shrink-0"
                      aria-hidden
                    />
                  ) : (
                    <span
                      className="border-input size-4 shrink-0 rounded-full border"
                      aria-hidden
                    />
                  )}
                  <span
                    className={cn(
                      "flex-1",
                      !p.covered && "text-muted-foreground",
                    )}
                  >
                    {p.label}
                  </span>
                  <span className="caption tabular-nums">
                    {p.covered
                      ? setCount(p.sets)
                      : p.daysSince == null
                        ? "noch nie"
                        : `vor ${p.daysSince} T.`}
                  </span>
                </li>
              ))}
            </ul>
            {cov.stalePatterns.length > 0 && (
              <p className="text-caution mt-3 text-xs">
                Länger als {cov.staleAfterDays} Tage nicht trainiert:{" "}
                {cov.stalePatterns.map((p) => PATTERN_LABELS[p]).join(", ")}
              </p>
            )}
            {cov.unclassifiedSets > 0 && (
              <p className="caption mt-3">
                Dazu {setCount(cov.unclassifiedSets)} Isolationsübungen ohne
                Bewegungsmuster.
              </p>
            )}
          </>
        )}
      </section>

      {/* Sessions --------------------------------------------------------- */}
      <section className="panel">
        <h2 className="px-5 pt-5 text-sm font-medium">Einheiten</h2>
        <ul className="mt-2 divide-y">
          {data.sessions.map((session) => (
            <li key={session.date}>
              <button
                type="button"
                onClick={() => onOpenDay(session.date)}
                className="hover:bg-accent/60 focus-visible:bg-accent/60 flex w-full items-center gap-3 px-5 py-3 text-left outline-none sm:gap-4"
              >
                <span className="w-[4.25rem] shrink-0 text-sm font-medium whitespace-nowrap sm:w-24">
                  {day(session.date, { day: "numeric", month: "short" })}
                </span>
                <span className="text-muted-foreground line-clamp-2 min-w-0 flex-1 text-sm">
                  {session.exercises.join(" · ")}
                </span>
                {session.records > 0 && (
                  <span className="text-good flex shrink-0 items-center gap-1 text-xs font-medium">
                    <Trophy className="size-3.5" aria-hidden />
                    {session.records}
                  </span>
                )}
                <span className="shrink-0 text-right text-sm tabular-nums">
                  {setCount(session.sets)}
                  <span className="caption block">
                    {fmtInt(session.volumeKg)} kg
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
