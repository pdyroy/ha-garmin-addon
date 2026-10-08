"use client";

import { ChevronRight, HeartPulse, Minus, Plus, Timer } from "lucide-react";

import { Button } from "@acme/ui/button";

import { sportIcon } from "~/lib/sport-labels";
import { IngressLink as Link } from "./ingress-link";

interface WorkoutCardProps {
  id?: string;
  title: string | null;
  description: string | null;
  sportType: string | null;
  targetDurationMin: number | null;
  targetDurationMax: number | null;
  targetHrZoneLow: number | null;
  targetHrZoneHigh: number | null;
  explanation: string | null;
  isLoading?: boolean;
  onAdjust?: (direction: "harder" | "easier") => void;
}

export function WorkoutCard({
  id,
  title,
  sportType,
  targetDurationMin,
  targetDurationMax,
  targetHrZoneLow,
  targetHrZoneHigh,
  explanation,
  isLoading,
  onAdjust,
}: WorkoutCardProps) {
  if (isLoading) {
    return (
      <div className="panel animate-pulse p-5">
        <div className="bg-muted h-4 w-1/3 rounded" />
        <div className="bg-muted mt-3 h-6 w-1/2 rounded" />
        <div className="bg-muted mt-3 h-4 w-3/4 rounded" />
      </div>
    );
  }

  if (!title) {
    return (
      <section className="panel p-5">
        <h2 className="text-sm font-medium">Heutiges Workout</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          Für heute ist nichts geplant. Die Empfehlung oben gilt trotzdem.
        </p>
      </section>
    );
  }

  const isRest = sportType === "rest";
  const Icon = sportIcon(sportType);

  return (
    <section className="panel flex flex-col p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Heutiges Workout</h2>
        {id && !isRest && (
          <Link
            href={`/workout/${id}`}
            className="text-primary inline-flex items-center gap-0.5 text-xs font-medium hover:underline"
          >
            Ablauf <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </div>

      <p className="mt-3 flex items-center gap-2 text-lg font-semibold">
        <Icon className="text-muted-foreground size-5 shrink-0" aria-hidden />
        {title}
      </p>

      {!isRest && (
        <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {targetDurationMin != null && targetDurationMax != null && (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Timer className="size-4" aria-hidden />
              {targetDurationMin}–{targetDurationMax} min
            </span>
          )}
          {targetHrZoneLow != null && targetHrZoneHigh != null && (
            <span className="inline-flex items-center gap-1.5">
              <HeartPulse className="size-4" aria-hidden />
              Zone {targetHrZoneLow}
              {targetHrZoneLow !== targetHrZoneHigh
                ? `–${targetHrZoneHigh}`
                : ""}
            </span>
          )}
        </div>
      )}

      {explanation && (
        <p className="text-muted-foreground mt-3 text-sm text-pretty">
          {explanation}
        </p>
      )}

      {!isRest && onAdjust && (
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onAdjust("easier")}
          >
            <Minus aria-hidden /> Leichter
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onAdjust("harder")}
          >
            <Plus aria-hidden /> Härter
          </Button>
        </div>
      )}
    </section>
  );
}
