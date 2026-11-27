"use client";

import { ChevronRight, Minus, Plus } from "lucide-react";

import { Button } from "@acme/ui/button";

import { IngressLink as Link } from "./ingress-link";

interface PlannedWorkoutProps {
  id?: string;
  title: string | null;
  sportType: string | null;
  targetHrZoneLow: number | null;
  targetHrZoneHigh: number | null;
  onAdjust: (direction: "harder" | "easier") => void;
}

/**
 * The planned session behind today's recommendation, as one line inside the
 * recommendation card: its target zone, the step-by-step, and the two
 * buttons that make it easier or harder. It used to be a card of its own,
 * which put the same session on the page twice with two sets of actions.
 */
export function PlannedWorkout({
  id,
  title,
  sportType,
  targetHrZoneLow,
  targetHrZoneHigh,
  onAdjust,
}: PlannedWorkoutProps) {
  // Nothing to adjust on a rest day (the engine's sportType, see
  // getRestRecommendation), and nothing to show without a plan.
  if (!title || sportType === "rest") return null;

  // The duration is the recommendation's to state, once, above; this line
  // adds only what the plan knows on top of it.
  const zone =
    targetHrZoneLow != null && targetHrZoneHigh != null
      ? `Zone ${targetHrZoneLow}${targetHrZoneLow !== targetHrZoneHigh ? `–${targetHrZoneHigh}` : ""}`
      : null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-4">
      <p className="text-sm">
        <span className="text-muted-foreground">Im Plan: </span>
        {id ? (
          <Link
            href={`/workout/${id}`}
            className="text-primary inline-flex items-center gap-0.5 font-medium hover:underline"
          >
            {title}
            <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        ) : (
          <span className="font-medium">{title}</span>
        )}
        {zone && <span className="text-muted-foreground"> in {zone}</span>}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => onAdjust("easier")}>
          <Minus aria-hidden /> Leichter
        </Button>
        <Button variant="outline" size="sm" onClick={() => onAdjust("harder")}>
          <Plus aria-hidden /> Härter
        </Button>
      </div>
    </div>
  );
}
