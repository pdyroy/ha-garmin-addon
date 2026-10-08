// SPDX-FileCopyrightText: 2026 Anil Belur <askb23@gmail.com>
// SPDX-License-Identifier: Apache-2.0
"use client";

import type { TargetStrainBand } from "@acme/engine";

interface Props {
  targetStrain: TargetStrainBand | null;
  isLoading?: boolean;
}

const ZONE_COLOR: Record<string, string> = {
  prime: "var(--good)",
  high: "var(--good)",
  moderate: "var(--caution)",
  low: "var(--elevated)",
  poor: "var(--concern)",
};

export function DailyOutlookCard({ targetStrain, isLoading }: Props) {
  if (isLoading) {
    return (
      <div className="panel animate-pulse p-5">
        <div className="bg-muted h-5 w-40 rounded" />
        <div className="bg-muted mt-3 h-10 rounded" />
      </div>
    );
  }

  if (!targetStrain) return null;

  const { min, max, target, label, rationale, readinessZone } = targetStrain;
  const color = ZONE_COLOR[readinessZone] ?? "var(--muted-foreground)";

  // Visualise band as a 0-21 horizontal scale.
  const pctLeft = (min / 21) * 100;
  const pctRight = (max / 21) * 100;
  const pctTarget = (target / 21) * 100;

  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Ziel-Strain heute</h2>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-medium"
          style={{
            backgroundColor: `color-mix(in oklab, ${color} 13%, transparent)`,
            color,
          }}
        >
          {label}
        </span>
      </div>

      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">
          {String(min).replace(".", ",")}–{String(max).replace(".", ",")}
        </span>
        <span className="text-muted-foreground text-xs">/ 21</span>
      </div>

      {/* 0-21 strain scale band */}
      <div className="mt-3">
        <div className="bg-muted relative h-2 w-full overflow-hidden rounded-full">
          <div
            className="absolute top-0 h-full rounded-full"
            style={{
              left: `${pctLeft}%`,
              width: `${pctRight - pctLeft}%`,
              backgroundColor: color,
            }}
          />
          <div
            className="bg-foreground absolute top-1/2 h-3 w-0.5 -translate-y-1/2"
            style={{ left: `${pctTarget}%` }}
            aria-hidden
          />
        </div>
        <div className="text-muted-foreground mt-1.5 flex justify-between text-[11px] tabular-nums">
          <span>0</span>
          <span>Leicht</span>
          <span>Moderat</span>
          <span>Intensiv</span>
          <span>21</span>
        </div>
      </div>

      <p className="text-muted-foreground mt-3 text-sm text-pretty">
        {rationale}
      </p>
    </section>
  );
}
