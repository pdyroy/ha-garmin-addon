// SPDX-FileCopyrightText: 2026 Anil Belur <askb23@gmail.com>
// SPDX-License-Identifier: Apache-2.0
"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@acme/api";
import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";

import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtPct } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";

type TrendPayload = RouterOutputs["coach"]["adherenceTrend"];
type TrendPoint = TrendPayload["points"][number];
type TrendStatus = TrendPoint["status"] | "no-data";

type Cell = {
  date: string;
  point: TrendPoint | null;
};

const WINDOWS = [7, 14, 28] as const;
type WindowDays = (typeof WINDOWS)[number];

const POSITIVE_STATUSES = new Set<TrendStatus>([
  "completed",
  "partial",
  "extra",
]);

const NEGATIVE_STATUSES = new Set<TrendStatus>(["missed"]);

const STATUS_LABEL: Record<TrendStatus, string> = {
  completed: "Abgeschlossen",
  partial: "Teilweise",
  extra: "Extra",
  missed: "Verpasst",
  "no-plan": "Kein Plan",
  "no-data": "Keine Daten",
};

const STATUS_STYLE: Record<TrendStatus, string> = {
  completed: "bg-good",
  partial: "bg-good",
  extra: "bg-good",
  missed: "bg-concern",
  "no-plan": "bg-muted-foreground/40",
  "no-data": "bg-muted",
};

function isoDayInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  return year && month && day
    ? `${year}-${month}-${day}`
    : date.toISOString().slice(0, 10);
}

function shiftIsoDay(date: string, days: number): string {
  const next = new Date(`${date}T12:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function normalizePayload(data: TrendPayload | TrendPoint[] | undefined) {
  return Array.isArray(data) ? data : (data?.points ?? []);
}

function statusPriority(status: TrendPoint["status"]): number {
  if (status === "missed") return 3;
  if (POSITIVE_STATUSES.has(status)) return 2;
  return 1;
}

function selectDailyPoint(
  current: TrendPoint | undefined,
  candidate: TrendPoint,
): TrendPoint {
  if (!current) return candidate;

  const currentPriority = statusPriority(current.status);
  const candidatePriority = statusPriority(candidate.status);
  if (candidatePriority !== currentPriority) {
    return candidatePriority > currentPriority ? candidate : current;
  }

  return candidate.status.localeCompare(current.status) > 0
    ? candidate
    : current;
}

function buildCells(
  points: TrendPoint[],
  days: WindowDays,
  timezone: string,
): Cell[] {
  const pointsByDate = points.reduce<Map<string, TrendPoint>>((map, point) => {
    map.set(point.date, selectDailyPoint(map.get(point.date), point));
    return map;
  }, new Map());
  const endDate = isoDayInTimezone(new Date(), timezone);
  const startDate = shiftIsoDay(endDate, -(days - 1));

  return Array.from({ length: days }, (_, index) => {
    const date = shiftIsoDay(startDate, index);
    return { date, point: pointsByDate.get(date) ?? null };
  });
}

function adherenceRate(points: TrendPoint[]): number {
  const positive = points.filter((point) =>
    POSITIVE_STATUSES.has(point.status),
  ).length;
  const negative = points.filter((point) =>
    NEGATIVE_STATUSES.has(point.status),
  ).length;
  const denominator = positive + negative;

  if (denominator === 0) return 0;
  return Math.round((positive / denominator) * 100);
}

function currentStreak(points: TrendPoint[]): number {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  let streak = 0;

  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index]!;
    if (POSITIVE_STATUSES.has(point.status)) {
      streak += 1;
      continue;
    }
    if (NEGATIVE_STATUSES.has(point.status)) break;
  }

  return streak;
}

function formatDeviation(point: TrendPoint | null): string {
  if (!point) return "Keine Plantreue-Daten erfasst";

  const planned = point.plannedDurationMin;
  const actual = point.actualDurationMin;
  if (planned == null) {
    return actual > 0 ? `Tatsächlich ${actual} Min.` : "Kein geplantes Workout";
  }

  const delta = actual - planned;
  const deltaLabel =
    delta === 0 ? "im Ziel" : `${delta > 0 ? "+" : ""}${delta} Min.`;
  return `Geplant ${planned} Min., tatsächlich ${actual} Min. (${deltaLabel})`;
}

function cellLabel(cell: Cell, timezone: string): string {
  const status = cell.point?.status ?? "no-data";
  const day = formatDateInTz(cell.date, timezone, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${day}: ${STATUS_LABEL[status]}. ${formatDeviation(cell.point)}`;
}

function AdherenceSkeleton({ days }: { days: WindowDays }) {
  return (
    <section
      aria-busy="true"
      aria-label="Plantreue-Trend wird geladen"
      className="panel animate-pulse p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="bg-muted h-6 w-40 rounded-full" />
        <div className="bg-muted h-8 w-36 rounded-full" />
      </div>
      <div className="bg-muted mt-5 h-10 w-24 rounded" />
      <div className="bg-muted mt-2 h-4 w-32 rounded" />
      <div className="mt-5 flex gap-1">
        {Array.from({ length: days }, (_, index) => (
          <div key={index} className="bg-muted h-8 flex-1 rounded" />
        ))}
      </div>
    </section>
  );
}

export function AdherenceTrendCard({ userId }: { userId: string }) {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const [days, setDays] = useState<WindowDays>(14);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const query = useQuery(
    trpc.coach.adherenceTrend.queryOptions({ userId, days }),
  );

  const points = useMemo(
    () =>
      normalizePayload(query.data as TrendPayload | TrendPoint[] | undefined),
    [query.data],
  );
  const source = Array.isArray(query.data)
    ? "audit"
    : (query.data?.source ?? "audit");
  const title = source === "activity" ? "Trainingsserie" : "Plantreue";
  const sourceLabel =
    source === "activity"
      ? "Basierend auf Garmin-Aktivitäten"
      : "Basierend auf Coach-Plänen";
  const cells = useMemo(
    () => buildCells(points, days, timezone),
    [days, points, timezone],
  );
  const selectedCell =
    cells.find((cell) => cell.date === selectedDate) ?? cells.at(-1) ?? null;
  const rate = adherenceRate(points);
  const streak = currentStreak(points);

  if (query.isLoading) return <AdherenceSkeleton days={days} />;

  if (query.isError) {
    return (
      <section className="panel p-5">
        <h2 className="font-medium">Plantreue-Trend nicht verfügbar</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          Pacer konnte deinen Plantreue-Trend nicht laden. Bitte versuche es
          erneut.
        </p>
        <Button
          className="mt-4 w-full sm:w-auto"
          onClick={() => void query.refetch()}
        >
          Erneut versuchen
        </Button>
      </section>
    );
  }

  return (
    <section className="panel p-5" data-testid="adherence-trend-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">{title}</h2>
          <p className="text-muted-foreground text-xs">{sourceLabel}</p>
        </div>
        <div
          className="bg-muted inline-flex shrink-0 rounded-lg p-0.5"
          role="group"
          aria-label="Zeitraum"
        >
          {WINDOWS.map((windowDays) => (
            <button
              key={windowDays}
              type="button"
              className={cn(
                "focus-visible:ring-ring h-7 rounded-md px-2.5 text-xs font-medium tabular-nums transition-colors focus-visible:ring-2 focus-visible:outline-none",
                days === windowDays
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              aria-pressed={days === windowDays}
              onClick={() => setDays(windowDays)}
            >
              {windowDays} T
            </button>
          ))}
        </div>
      </div>

      {points.length === 0 ? (
        <p className="text-muted-foreground mt-5 rounded-xl border border-dashed p-4 text-sm">
          Die Plantreue-Verfolgung beginnt nach deiner ersten Coach-Empfehlung.
          Öffne die heutige Empfehlung oben, um loszulegen.
        </p>
      ) : (
        <>
          <div className="mt-5 flex items-end gap-3">
            <div
              className="text-3xl font-semibold tracking-tight tabular-nums"
              aria-label={`Plantreue-Rate ${rate} Prozent`}
              data-testid="adherence-rate"
            >
              {fmtPct(rate, 0)}
            </div>
            <p className="text-muted-foreground pb-1 text-sm">
              Plantreue-Rate · {streak} {streak === 1 ? "Tag" : "Tage"} aktuelle
              Serie
            </p>
          </div>

          <div
            className="mt-5 flex gap-1"
            aria-label={`${days}-Tage-Plantreue-Übersicht`}
            data-testid="adherence-strip"
          >
            {cells.map((cell) => {
              const status = cell.point?.status ?? "no-data";
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={cn(
                    "focus-visible:ring-ring h-8 min-w-0 flex-1 rounded-[3px] transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:outline-none",
                    selectedCell?.date === cell.date
                      ? "ring-foreground/60 ring-offset-card ring-2 ring-offset-1"
                      : null,
                    STATUS_STYLE[status],
                  )}
                  title={cellLabel(cell, timezone)}
                  aria-label={cellLabel(cell, timezone)}
                  aria-pressed={selectedCell?.date === cell.date}
                  onClick={() => setSelectedDate(cell.date)}
                  onFocus={() => setSelectedDate(cell.date)}
                  onMouseEnter={() => setSelectedDate(cell.date)}
                  data-testid="adherence-cell"
                />
              );
            })}
          </div>

          {selectedCell ? (
            <p
              className="text-muted-foreground mt-3 text-xs"
              aria-live="polite"
            >
              {cellLabel(selectedCell, timezone)}
            </p>
          ) : null}

          <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span>
              <span className="bg-good mr-1 inline-block h-2 w-2 rounded-sm" />
              Positiv
            </span>
            <span>
              <span className="bg-concern mr-1 inline-block h-2 w-2 rounded-sm" />
              Verpasst
            </span>
            <span>
              <span className="bg-muted-foreground/40 mr-1 inline-block h-2 w-2 rounded-sm" />
              Kein Plan
            </span>
            <span>
              <span className="bg-muted mr-1 inline-block h-2 w-2 rounded-sm" />
              Keine Daten
            </span>
          </div>
        </>
      )}
    </section>
  );
}
