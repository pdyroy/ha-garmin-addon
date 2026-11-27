"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Trash2 } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { PATTERN_LABELS } from "@acme/engine";
import { Button } from "@acme/ui/button";
import { toast } from "@acme/ui/toast";

import { RangeBar } from "~/components/range-bar";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtInt, fmtKg } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { setText } from "./log";

/** One exercise over time: the records, the strength curve, every session. */
function ExerciseDetail({
  exerciseId,
  onBack,
}: {
  exerciseId: string;
  onBack: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const timezone = useUserTimezone();
  const { data, isLoading } = useQuery(
    trpc.strength.exercise.queryOptions({ exerciseId }),
  );
  const remove = useMutation(
    trpc.strength.deleteExercise.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(trpc.strength.pathFilter());
        toast.success("Übung entfernt — geloggte Sätze bleiben erhalten");
        onBack();
      },
      onError: (err) => toast.error(err.message),
    }),
  );

  const day = (date: string, options: Intl.DateTimeFormatOptions) =>
    formatDateInTz(date, timezone, options);
  const short = (date: string) =>
    day(date, { day: "numeric", month: "short", year: "2-digit" });

  if (isLoading || !data) {
    return (
      <div className="panel bg-muted h-64 animate-pulse" aria-busy="true" />
    );
  }

  const { records, sessions } = data;
  const latest = sessions.at(-1);
  const loaded = sessions.filter((s) => s.e1rmKg != null);
  const e1rms = loaded.map((s) => s.e1rmKg!);

  const rows = [
    records.e1rm && {
      label: "1RM (geschätzt)",
      value: `${fmtKg(Math.round(records.e1rm.e1rmKg * 10) / 10)} kg`,
      detail: `aus ${fmtKg(records.e1rm.weightKg)} kg × ${records.e1rm.reps}`,
      date: records.e1rm.date,
    },
    records.weight && {
      label: "Schwerstes Gewicht",
      value: `${fmtKg(records.weight.weightKg)} kg`,
      detail: `× ${records.weight.reps}`,
      date: records.weight.date,
    },
    records.volume && {
      label: "Größtes Volumen einer Einheit",
      value: `${fmtInt(records.volume.volumeKg)} kg`,
      detail: "",
      date: records.volume.date,
    },
    // On a loaded lift the rep maxes below say this better.
    records.reps &&
      !records.weight && {
        label: "Meiste Wiederholungen in einem Satz",
        value: String(records.reps.reps),
        detail:
          records.reps.weightKg != null
            ? `mit ${fmtKg(records.reps.weightKg)} kg`
            : "",
        date: records.reps.date,
      },
  ].filter((r) => r !== null && r !== false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="text-primary focus-visible:ring-ring inline-flex min-h-8 items-center gap-0.5 rounded-sm text-sm hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            <ChevronLeft className="size-4" aria-hidden /> Alle Übungen
          </button>
          <h2 className="mt-1 text-xl font-semibold">{data.name}</h2>
          <p className="caption">
            {data.pattern ? PATTERN_LABELS[data.pattern] : "Isolation"} ·{" "}
            {sessions.length} {sessions.length === 1 ? "Einheit" : "Einheiten"}
          </p>
        </div>
        {data.custom && (
          <Button
            variant="outline"
            onClick={() => remove.mutate({ id: exerciseId })}
            disabled={remove.isPending}
          >
            <Trash2 aria-hidden /> Übung entfernen
          </Button>
        )}
      </div>

      {sessions.length === 0 ? (
        <section className="panel p-5">
          <p className="text-muted-foreground text-sm">
            Für diese Übung ist noch kein Satz geloggt.
          </p>
        </section>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Records --------------------------------------------------- */}
            <section className="panel">
              <h3 className="px-5 pt-5 text-sm font-medium">Rekorde</h3>
              <table className="mt-2 w-full text-sm">
                <tbody className="divide-y">
                  {rows.map((row) => (
                    <tr key={row.label}>
                      <th
                        scope="row"
                        className="py-2.5 pl-5 text-left font-normal"
                      >
                        {row.label}
                        {row.detail && (
                          <span className="caption block">{row.detail}</span>
                        )}
                      </th>
                      <td className="value px-3 py-2.5 text-right whitespace-nowrap">
                        {row.value}
                      </td>
                      <td className="caption py-2.5 pr-5 text-right whitespace-nowrap">
                        {short(row.date)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Where the latest session sits between the weakest and the
                  strongest day on record. */}
              {latest?.e1rmKg != null && e1rms.length >= 3 && (
                <div className="border-t px-5 py-4">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span>Letzte Einheit</span>
                    <span>
                      <span className="value">
                        {fmtKg(Math.round(latest.e1rmKg * 10) / 10)} kg
                      </span>{" "}
                      <span className="caption">geschätztes 1RM</span>
                    </span>
                  </div>
                  <RangeBar
                    className="mt-2"
                    value={latest.e1rmKg}
                    min={Math.min(...e1rms)}
                    max={Math.max(...e1rms)}
                    range={{
                      low: Math.min(...e1rms.slice(-6)),
                      high: Math.max(...e1rms.slice(-6)),
                    }}
                    label={`Letzte Einheit ${fmtKg(Math.round(latest.e1rmKg))} kg, bisher ${fmtKg(Math.round(Math.min(...e1rms)))} bis ${fmtKg(Math.round(Math.max(...e1rms)))} kg`}
                  />
                  <p className="caption mt-1">
                    Skala: schwächste bis stärkste Einheit. Markiert: die Spanne
                    der letzten sechs.
                  </p>
                </div>
              )}
            </section>

            {/* Strength curve -------------------------------------------- */}
            {loaded.length >= 2 && (
              <section className="panel p-5">
                <h3 className="text-sm font-medium">Kraftverlauf</h3>
                <p className="caption mt-0.5">
                  Durchgezogen: geschätztes 1RM · gestrichelt: schwerster Satz ·
                  je Einheit, in kg
                </p>
                <div className="mt-4 h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={loaded}
                      margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
                    >
                      <CartesianGrid vertical={false} strokeDasharray="3 3" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(v: string) =>
                          day(v, { day: "numeric", month: "numeric" })
                        }
                        tick={{ fontSize: 10 }}
                        minTickGap={32}
                      />
                      <YAxis
                        width={36}
                        tick={{ fontSize: 10 }}
                        domain={["dataMin - 5", "dataMax + 5"]}
                        tickFormatter={(v: number) => String(Math.round(v))}
                      />
                      <Tooltip
                        labelFormatter={(v) =>
                          typeof v === "string" ? short(v) : ""
                        }
                        formatter={(v, name) => [
                          `${typeof v === "number" ? fmtKg(Math.round(v * 10) / 10) : "—"} kg`,
                          name === "e1rmKg"
                            ? "1RM (geschätzt)"
                            : "Schwerster Satz",
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="e1rmKg"
                        stroke="var(--chart-1)"
                        strokeWidth={2}
                        dot={{ r: 2.5 }}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="topWeightKg"
                        stroke="var(--muted-foreground)"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>
            )}
          </div>

          {/* Rep maxes --------------------------------------------------- */}
          {records.repMaxes.length > 0 && (
            <section className="panel p-5">
              <h3 className="text-sm font-medium">Wiederholungsmaxima</h3>
              <p className="caption mt-0.5">
                Schwerstes Gewicht, das für mindestens so viele Wiederholungen
                bewegt wurde
              </p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[28rem] text-sm">
                  <thead>
                    <tr className="caption border-b">
                      {records.repMaxes.map((m) => (
                        <th
                          key={m.reps}
                          className="px-2 py-1.5 text-right font-normal"
                        >
                          {m.reps} Wdh.
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {records.repMaxes.map((m) => (
                        <td key={m.reps} className="value px-2 py-2 text-right">
                          {fmtKg(m.weightKg)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      {records.repMaxes.map((m) => (
                        <td
                          key={m.reps}
                          className="caption px-2 pb-1 text-right whitespace-nowrap"
                        >
                          {day(m.date, {
                            day: "numeric",
                            month: "numeric",
                            year: "2-digit",
                          })}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Sessions ---------------------------------------------------- */}
          <section className="panel">
            <h3 className="px-5 pt-5 text-sm font-medium">Alle Einheiten</h3>
            <ul className="mt-2 divide-y">
              {[...sessions].reverse().map((session) => (
                <li
                  key={session.date}
                  className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-5 py-2.5 text-sm"
                >
                  <span className="w-24 shrink-0 font-medium">
                    {short(session.date)}
                  </span>
                  <span className="min-w-0 flex-1 tabular-nums">
                    {session.sets.map(setText).join(" · ")}
                  </span>
                  {session.volumeKg > 0 && (
                    <span className="caption shrink-0 tabular-nums">
                      {fmtInt(session.volumeKg)} kg
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/** Every exercise, the ones in use first; pick one for its history. */
export function StrengthExercises({
  exerciseId,
  onSelect,
}: {
  exerciseId: string | null;
  onSelect: (exerciseId: string | null) => void;
}) {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const [query, setQuery] = useState("");
  const exercises = useQuery(trpc.strength.exercises.queryOptions());

  if (exerciseId) {
    return (
      <ExerciseDetail exerciseId={exerciseId} onBack={() => onSelect(null)} />
    );
  }

  const needle = query.trim().toLowerCase();
  const list = (exercises.data ?? []).filter((e) =>
    e.name.toLowerCase().includes(needle),
  );

  return (
    <section className="panel mx-auto max-w-2xl">
      <div className="border-b p-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Übung suchen"
          aria-label="Übung suchen"
          className="bg-background border-input focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-md border px-3 text-base outline-none focus-visible:ring-[3px]"
        />
      </div>
      {exercises.isLoading ? (
        <div
          className="bg-muted m-3 h-40 animate-pulse rounded-md"
          aria-busy="true"
        />
      ) : (
        <ul className="divide-y">
          {list.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onSelect(e.id)}
                className="hover:bg-accent/60 focus-visible:bg-accent/60 flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm outline-none"
              >
                <span>
                  {e.name}
                  <span className="caption block">
                    {e.pattern
                      ? PATTERN_LABELS[e.pattern]
                      : e.custom
                        ? "Eigene Übung"
                        : "Isolation"}
                  </span>
                </span>
                <span className="caption shrink-0">
                  {e.lastUsed
                    ? `zuletzt ${formatDateInTz(e.lastUsed, timezone, { day: "numeric", month: "short" })}`
                    : "noch nie"}
                </span>
              </button>
            </li>
          ))}
          {list.length === 0 && (
            <li className="text-muted-foreground p-4 text-sm">
              Keine Übung mit diesem Namen. Neue Übungen legst du im Log über
              „Übung hinzufügen“ an.
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
