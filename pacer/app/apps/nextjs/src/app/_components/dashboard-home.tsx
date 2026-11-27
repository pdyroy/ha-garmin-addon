"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";

import type { TargetStrainBand } from "@acme/engine";

import type { ReadinessComponent } from "./readiness-card";
import type { Tone } from "~/components/tone";
import {
  formatDateInTz,
  getGreeting,
  useUserTimezone,
} from "~/lib/format-date";
import { fmtNum } from "~/lib/format-number";
import { sportIcon, sportLabel } from "~/lib/sport-labels";
import { useTRPC } from "~/trpc/react";
import { AdherenceTrendCard } from "./adherence-trend-card";
import { DailyOutlookCard } from "./daily-outlook-card";
import { FindingsCard } from "./findings-card";
import { IngressLink as Link } from "./ingress-link";
import { ReadinessCard, ReadinessDrivers } from "./readiness-card";
import { getReadinessComponent } from "./readiness-helpers";
import { TodayRecommendationCard } from "./today-recommendation-card";
import { PlannedWorkout } from "./workout-card";

type DataQualityStatus = "good" | "missing" | "stale";

/**
 * Readiness components are all 0–100, higher = better. Thresholds follow the
 * engine's z-score mapping: ≥ upper is a normal-to-good day, below lower is
 * worth a look.
 */
const COMPONENTS: {
  label: string;
  top: string;
  nested: string;
  bands: [number, number];
  verdicts: [string, string, string];
}[] = [
  {
    label: "Schlaf",
    top: "sleepQuantityComponent",
    nested: "sleepQuantity",
    bands: [70, 40],
    verdicts: ["gut", "mittel", "knapp"],
  },
  {
    label: "HRV",
    top: "hrvComponent",
    nested: "hrv",
    bands: [65, 35],
    verdicts: ["im Normbereich", "leicht unten", "deutlich unten"],
  },
  {
    label: "Belastung",
    top: "trainingLoadComponent",
    nested: "trainingLoad",
    bands: [60, 30],
    verdicts: ["ausgeglichen", "aufbauend", "hoch"],
  },
  {
    label: "Stress",
    top: "stressComponent",
    nested: "stress",
    bands: [60, 30],
    verdicts: ["niedrig", "moderat", "hoch"],
  },
];

function toComponent(
  r: Record<string, unknown> | null | undefined,
  c: (typeof COMPONENTS)[number],
): ReadinessComponent {
  const value = getReadinessComponent(r, c.top, c.nested);
  if (value == null) return { label: c.label, value: null };
  const [hi, lo] = c.bands;
  const idx = value >= hi ? 0 : value >= lo ? 1 : 2;
  const tone: Tone = (["good", "caution", "concern"] as const)[idx];
  return { label: c.label, value, tone, verdict: c.verdicts[idx] };
}

function formatDuration(mins: number | null): string {
  if (mins == null) return "—";
  if (mins < 60) return `${Math.round(mins)} min`;
  return `${Math.floor(mins / 60)} h ${String(Math.round(mins % 60)).padStart(2, "0")}`;
}

export function DashboardHome({ userId }: { userId: string }) {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const queryClient = useQueryClient();

  const readiness = useQuery(trpc.readiness.getToday.queryOptions());
  const workout = useQuery(trpc.workout.getToday.queryOptions());
  const findings = useQuery(trpc.readiness.getFindings.queryOptions());
  const recentActivities = useQuery(trpc.activity.getRecent.queryOptions());

  const adjustMutation = useMutation(
    trpc.workout.adjustDifficulty.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({
          queryKey: trpc.workout.getToday.queryKey(),
        });
      },
    }),
  );

  // The readiness payload comes in three shapes (cached row, fresh compute,
  // Garmin-native factors) — see readiness-helpers.ts.
  const r = readiness.data as Record<string, unknown> | null | undefined;
  const w = workout.data as Record<string, unknown> | null | undefined;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">{getGreeting(new Date(), timezone)}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {formatDateInTz(new Date(), timezone, {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </p>
      </header>

      {/* The morning question, answered first: how ready, and what to do.
          In source order the recommendation follows the score directly, so a
          phone shows both before anything else; from xl the recommendation
          takes the right-hand column next to score and drivers. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <ReadinessCard
          score={(r?.score as number | undefined) ?? null}
          explanation={(r?.explanation as string | undefined) ?? null}
          confidence={(r?.confidence as number | undefined) ?? null}
          dataQuality={
            (r?.dataQuality as
              | Record<
                  "hrv" | "sleep" | "restingHr" | "trainingLoad",
                  DataQualityStatus
                >
              | undefined) ?? null
          }
          doNotOverinterpret={
            (r?.doNotOverinterpret as boolean | undefined) ?? null
          }
          usual={findings.data?.usualReadiness ?? null}
          isLoading={readiness.isLoading}
        />
        <div className="flex xl:row-span-2 [&>*]:flex-1">
          <TodayRecommendationCard userId={userId}>
            <PlannedWorkout
              id={w?.id as string | undefined}
              title={(w?.title as string | undefined) ?? null}
              sportType={(w?.sportType as string | undefined) ?? null}
              targetHrZoneLow={
                (w?.targetHrZoneLow as number | undefined) ?? null
              }
              targetHrZoneHigh={
                (w?.targetHrZoneHigh as number | undefined) ?? null
              }
              onAdjust={(direction) => adjustMutation.mutate({ direction })}
            />
          </TodayRecommendationCard>
        </div>
        {r && (
          <ReadinessDrivers
            components={COMPONENTS.map((c) => toComponent(r, c))}
            actionSuggestion={
              (r.actionSuggestion as string | undefined) ?? null
            }
          />
        )}
      </div>

      <FindingsCard />

      <div className="grid gap-4 lg:grid-cols-2">
        <DailyOutlookCard
          targetStrain={
            (r?.targetStrain as TargetStrainBand | undefined) ?? null
          }
          isLoading={readiness.isLoading}
        />
        <AdherenceTrendCard userId={userId} />
      </div>

      <section aria-labelledby="recent-title" className="panel">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 id="recent-title" className="text-sm font-medium">
            Letzte Aktivitäten
          </h2>
          <Link
            href="/activities"
            className="text-primary inline-flex items-center gap-0.5 text-xs font-medium hover:underline"
          >
            Alle <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        </div>
        {recentActivities.isLoading ? (
          <div className="space-y-2 px-4 pb-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="bg-muted h-12 animate-pulse rounded-lg" />
            ))}
          </div>
        ) : recentActivities.data && recentActivities.data.length > 0 ? (
          <ul className="divide-y">
            {recentActivities.data.slice(0, 4).map((a) => {
              const Icon = sportIcon(a.sportType);
              return (
                <li key={a.id}>
                  <Link
                    href={`/activities/${a.id}`}
                    className="hover:bg-accent/60 flex items-center gap-3 px-4 py-3 transition-colors"
                  >
                    <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
                      <Icon className="size-[18px]" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {sportLabel(a.sportType)}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {formatDateInTz(a.startedAt, timezone, {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                        })}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      <span className="block font-medium">
                        {formatDuration(a.durationMinutes)}
                      </span>
                      {a.distanceMeters != null && a.distanceMeters > 0 && (
                        <span className="text-muted-foreground block text-xs">
                          {fmtNum(a.distanceMeters / 1000, 1)} km
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 pb-4 text-sm">
            Noch keine Aktivitäten synchronisiert.
          </p>
        )}
      </section>
    </div>
  );
}
