"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";

import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { RangeBar } from "~/components/range-bar";
import { TONE_TEXT } from "~/components/tone";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";

const DEVIATION: Record<"none" | "notable" | "strong", Tone | undefined> = {
  none: undefined,
  notable: "caution",
  strong: "concern",
};

/**
 * Last night's measurements, each on the athlete's own normal range. This is
 * the evidence under the readiness score: it shows which values moved, by how
 * much, and against what — and says so when a range does not exist yet.
 */
export function FindingsCard() {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const { data, isLoading } = useQuery(
    trpc.readiness.getFindings.queryOptions(),
  );

  if (isLoading) {
    return (
      <section className="panel animate-pulse p-5" aria-busy="true">
        <div className="bg-muted h-4 w-40 rounded" />
        <div className="mt-4 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-muted h-6 rounded" />
          ))}
        </div>
      </section>
    );
  }
  if (!data || data.findings.length === 0) return null;

  const building = data.findings.every((f) => f.range == null);

  return (
    <section className="panel" aria-labelledby="findings-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5">
        <h2 id="findings-title" className="text-sm font-medium">
          Messwerte der Nacht
        </h2>
        <p className="caption">
          {data.date &&
            formatDateInTz(data.date, timezone, {
              weekday: "short",
              day: "numeric",
              month: "long",
            })}
          {" · "}
          {building
            ? "Normbereich wird aufgebaut"
            : data.outside === 0
              ? "alle Werte im Normbereich"
              : `${data.outside} von ${data.findings.length} außerhalb des Normbereichs`}
        </p>
      </div>

      <table className="mt-3 w-full table-fixed text-sm">
        <thead>
          <tr className="caption border-b text-left">
            <th className="w-[6.75rem] py-2 pl-5 font-normal sm:w-44">
              Messgröße
            </th>
            <th className="w-[5.25rem] px-3 py-2 text-right font-normal sm:w-24">
              Wert
            </th>
            <th className="hidden w-28 px-3 py-2 text-right font-normal sm:table-cell">
              Normbereich
            </th>
            <th className="py-2 pr-5 font-normal">
              <span className="sr-only">Lage im Normbereich</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {data.findings.map((f) => {
            const tone = DEVIATION[f.deviation];
            const rangeText = f.range
              ? `${fmtNum(f.range.low, f.digits)}–${fmtNum(f.range.high, f.digits)}`
              : "—";
            return (
              <tr key={f.key}>
                <th scope="row" className="py-2.5 pl-5 text-left font-normal">
                  {f.label}
                </th>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  {/* A value outside its range is flagged like a lab does:
                      with an arrow, on either side, whatever it means. */}
                  {f.status === "above" && (
                    <ArrowUp
                      className={cn(
                        "mr-0.5 inline size-3.5 align-[-2px]",
                        tone ? TONE_TEXT[tone] : "text-muted-foreground",
                      )}
                      aria-label="über dem Normbereich"
                    />
                  )}
                  {f.status === "below" && (
                    <ArrowDown
                      className={cn(
                        "mr-0.5 inline size-3.5 align-[-2px]",
                        tone ? TONE_TEXT[tone] : "text-muted-foreground",
                      )}
                      aria-label="unter dem Normbereich"
                    />
                  )}
                  <span className={cn("value", tone && TONE_TEXT[tone])}>
                    {fmtNum(f.value, f.digits)}
                  </span>
                  {f.unit && (
                    <span className="text-muted-foreground ml-1 text-xs">
                      {f.unit}
                    </span>
                  )}
                </td>
                <td className="text-muted-foreground hidden px-3 py-2.5 text-right whitespace-nowrap tabular-nums sm:table-cell">
                  {rangeText}
                </td>
                <td className="py-2.5 pr-5">
                  <RangeBar
                    value={f.value}
                    range={f.range}
                    min={f.scale.min}
                    max={f.scale.max}
                    tone={tone}
                    label={
                      f.range
                        ? `${f.label} ${fmtNum(f.value, f.digits)} ${f.unit}, Normbereich ${rangeText}`
                        : `${f.label} ${fmtNum(f.value, f.digits)} ${f.unit}, noch kein Normbereich`
                    }
                  />
                  {f.range && (
                    <span className="caption block text-right tabular-nums sm:hidden">
                      {rangeText}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="caption border-t px-5 py-3">
        Normbereich: Mittelwert ± eine Standardabweichung deiner letzten 28
        Tage. Ein einzelner Wert außerhalb ist kein Befund — mehrere zugleich
        sind einen zweiten Blick wert.
      </p>
    </section>
  );
}
