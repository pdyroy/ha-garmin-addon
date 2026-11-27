// SPDX-FileCopyrightText: 2026 Anil Belur <askb23@gmail.com>
// SPDX-License-Identifier: Apache-2.0
"use client";

import type { FormEvent, ReactNode } from "react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Info, LoaderCircle, TriangleAlert } from "lucide-react";

import type { RouterOutputs } from "@acme/api";
import type { Recommendation, RuleTrace } from "@acme/engine";
import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { toast } from "@acme/ui/toast";

import { useTRPC } from "~/trpc/react";

type RecommendationPayload = RouterOutputs["coach"]["getDailyRecommendation"];
type RecommendationActionState = NonNullable<
  NonNullable<RecommendationPayload>["actionState"]
>;

interface TodayRecommendationCardProps {
  userId: string;
  date?: string;
  /** Rendered below the actions: the planned session behind the advice. */
  children?: ReactNode;
}

const ACTION_LABEL: Record<Recommendation["action"], string> = {
  workout: "Workout",
  rest: "Ruhetag",
  active_recovery: "Aktive Erholung",
  deload: "Deload",
};

const ACTION_STATE_LABEL: Record<RecommendationActionState["kind"], string> = {
  intervention_accept: "Angenommen",
  intervention_skip: "Übersprungen",
  intervention_defer: "Verschoben",
};

const SEVERITY_STYLE: Record<
  RuleTrace["severity"],
  { label: string; Icon: typeof Info; className: string }
> = {
  info: { label: "Info", Icon: Info, className: "text-info" },
  warn: { label: "Warnung", Icon: TriangleAlert, className: "text-caution" },
  block: { label: "Blockiert", Icon: Ban, className: "text-concern" },
};

/** German names for the engine's workout slugs; unknown slugs are title-cased. */
const WORKOUT_LABEL: Record<string, string> = {
  easy_run: "Lockerer Lauf",
  recovery_jog: "Regenerationslauf",
  steady_run: "Gleichmäßiger Lauf",
  run: "Lauf",
  tempo: "Tempolauf",
  tempo_run: "Tempolauf",
  long_run: "Langer Lauf",
  intervals: "Intervalle",
  vo2max_intervals: "VO2max-Intervalle",
  fartlek: "Fahrtspiel",
  strides: "Lauf + Steigerungen",
  endurance_ride: "Grundlagenausfahrt",
  recovery_spin: "Regenerationsfahrt",
  sweet_spot: "Sweet Spot",
  upper_heavy: "Oberkörper schwer",
  lower_heavy: "Unterkörper schwer",
  full_body: "Ganzkörper",
  deload: "Deload",
  rest: "Ruhetag",
  yoga: "Yoga",
  mobility: "Mobilität",
  race: "Wettkampf",
};

const INTENSITY_LABEL: Record<string, string> = {
  easy: "locker",
  recovery: "Erholung",
  moderate: "moderat",
  hard: "hart",
  max: "maximal",
};

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatHeadline(recommendation: Recommendation): string {
  if (recommendation.action !== "workout" || !recommendation.workoutType) {
    return ACTION_LABEL[recommendation.action];
  }
  return (
    WORKOUT_LABEL[recommendation.workoutType] ??
    titleCase(recommendation.workoutType)
  );
}

function formatDuration(durationMin: number | undefined): string {
  if (durationMin == null) return "Heute";
  if (durationMin < 60) return `${durationMin} min`;

  const hours = Math.floor(durationMin / 60);
  const minutes = durationMin % 60;
  return minutes === 0 ? `${hours} Std.` : `${hours} Std. ${minutes} min`;
}

function confidenceLevel(confidence: number): "low" | "medium" | "high" {
  if (confidence < 0.4) return "low";
  if (confidence < 0.7) return "medium";
  return "high";
}

const CONFIDENCE_LABEL: Record<ReturnType<typeof confidenceLevel>, string> = {
  low: "gering",
  medium: "mittel",
  high: "hoch",
};

function confidenceClass(level: ReturnType<typeof confidenceLevel>): string {
  if (level === "high") return "bg-good/12 text-good";
  if (level === "medium") return "bg-caution/12 text-caution";
  return "bg-elevated/12 text-elevated";
}

function shiftIsoDay(value: string, days: number): string {
  const shifted = new Date(`${value}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

const PENDING = <LoaderCircle className="animate-spin" aria-hidden />;

function RecommendationSkeleton() {
  return (
    <section
      aria-busy="true"
      aria-label="Lädt die heutige Empfehlung"
      className="panel animate-pulse p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="bg-muted h-6 w-36 rounded-full" />
        <div className="bg-muted h-6 w-20 rounded-full" />
      </div>
      <div className="bg-muted mt-4 h-5 w-5/6 rounded" />
      <div className="bg-muted mt-2 h-4 w-3/5 rounded" />
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <div className="bg-muted h-9 flex-1 rounded-md" />
        <div className="bg-muted h-9 flex-1 rounded-md" />
        <div className="bg-muted h-9 flex-1 rounded-md" />
      </div>
    </section>
  );
}

export function TodayRecommendationCard({
  userId,
  date,
  children,
}: TodayRecommendationCardProps) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [showAllRules, setShowAllRules] = useState(false);
  const [isDeferOpen, setIsDeferOpen] = useState(false);
  const [deferDate, setDeferDate] = useState("");
  const [deferError, setDeferError] = useState<string | null>(null);
  const queryInput = date ? { userId, date } : { userId };
  const query = useQuery(
    trpc.coach.getDailyRecommendation.queryOptions(queryInput),
  );

  const handleMutationSuccess = (message: string) => {
    toast.success(message);
    setIsDeferOpen(false);
    void queryClient.invalidateQueries({
      queryKey: trpc.coach.getDailyRecommendation.queryKey(queryInput),
    });
  };

  const acceptMutation = useMutation(
    trpc.coach.accept.mutationOptions({
      onSuccess: () => handleMutationSuccess("Empfehlung angenommen"),
      onError: (error) => toast.error(error.message),
    }),
  );
  const skipMutation = useMutation(
    trpc.coach.skip.mutationOptions({
      onSuccess: () => handleMutationSuccess("Empfehlung übersprungen"),
      onError: (error) => toast.error(error.message),
    }),
  );
  const deferMutation = useMutation(
    trpc.coach.defer.mutationOptions({
      onSuccess: () => handleMutationSuccess("Empfehlung verschoben"),
      onError: (error) => toast.error(error.message),
    }),
  );
  const isAnyMutationPending =
    acceptMutation.isPending ||
    skipMutation.isPending ||
    deferMutation.isPending;

  if (query.isLoading) return <RecommendationSkeleton />;

  if (query.isError) {
    return (
      <section className="panel p-5">
        <h2 className="font-medium">Empfehlung nicht verfügbar</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          Pacer konnte die heutige Empfehlung nicht laden. Bitte versuch es noch
          einmal.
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

  const data = query.data;

  if (!data?.recommendation) {
    return (
      <section className="panel p-5">
        <h2 className="font-medium">Keine Empfehlung für heute</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          Pacer konnte keine Empfehlung laden. Versuch es nach dem nächsten Sync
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

  const recommendation = data.recommendation;
  const auditId = data.auditId;
  const effectiveDate = data.date;
  const actionState = data.actionState;
  const minDeferDate = shiftIsoDay(effectiveDate, 1);
  const actionInput = { userId, date: effectiveDate, auditId };
  const firedRules = recommendation.rules.filter((rule) => rule.fired);
  const visibleRules = showAllRules ? recommendation.rules : firedRules;
  const confidence = confidenceLevel(recommendation.confidence);

  function openDeferPicker() {
    setDeferDate(minDeferDate);
    setDeferError(null);
    setIsDeferOpen(true);
  }

  function updateDeferDate(value: string) {
    setDeferDate(value);
    setDeferError(
      value && value <= effectiveDate
        ? "Wähle ein Datum nach dem Empfehlungsdatum."
        : null,
    );
  }

  function submitDefer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deferDate || deferDate <= effectiveDate) {
      setDeferError("Wähle ein Datum nach dem Empfehlungsdatum.");
      return;
    }
    deferMutation.mutate({ ...actionInput, deferToDate: deferDate });
  }

  const intensity = recommendation.intensity
    ? (INTENSITY_LABEL[recommendation.intensity] ?? recommendation.intensity)
    : null;

  return (
    <section
      className="panel flex flex-col p-5"
      data-testid="today-recommendation-card"
      aria-labelledby="recommendation-title"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="recommendation-title" className="text-sm font-medium">
          Empfehlung für heute
        </h2>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            confidenceClass(confidence),
          )}
          aria-label={`Konfidenz ${CONFIDENCE_LABEL[confidence]}, ${Math.round(
            recommendation.confidence * 100,
          )} Prozent`}
        >
          Konfidenz {CONFIDENCE_LABEL[confidence]}
        </span>
      </div>

      <p
        className="mt-3 text-2xl font-semibold tracking-tight"
        data-testid="today-recommendation-headline"
      >
        {formatHeadline(recommendation)}
      </p>
      <p
        className="text-muted-foreground mt-1 text-sm tabular-nums"
        data-testid="today-recommendation-duration"
      >
        {formatDuration(recommendation.durationMin)}
        {intensity ? ` · ${intensity}` : ""}
        {actionState ? (
          <span
            className="text-primary font-medium"
            data-testid="today-recommendation-action-state"
          >
            {" · "}
            {ACTION_STATE_LABEL[actionState.kind]}
            {actionState.deferToDate ? ` bis ${actionState.deferToDate}` : ""}
          </span>
        ) : null}
      </p>
      <p className="mt-3 text-sm text-pretty">{recommendation.reason}</p>

      <details className="group mt-4" data-testid="rule-trace-accordion">
        <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring w-fit cursor-pointer rounded text-sm font-medium focus-visible:ring-2 focus-visible:outline-none">
          Warum diese Empfehlung?
        </summary>
        <ul className="mt-3 space-y-2">
          {visibleRules.length > 0 ? (
            visibleRules.map((rule) => {
              const style = SEVERITY_STYLE[rule.severity];
              return (
                <li
                  key={rule.ruleId}
                  data-testid="rule-trace-row"
                  className="flex gap-2 text-sm"
                >
                  <style.Icon
                    className={cn("mt-0.5 size-4 shrink-0", style.className)}
                    aria-label={style.label}
                  />
                  <span>{rule.message}</span>
                </li>
              );
            })
          ) : (
            <li className="text-muted-foreground text-sm">
              Heute wurden keine Regeln ausgelöst.
            </li>
          )}
        </ul>
        {!showAllRules && recommendation.rules.length > firedRules.length && (
          <Button
            type="button"
            variant="link"
            className="mt-1 h-auto px-0 text-xs"
            onClick={() => setShowAllRules(true)}
          >
            Alle geprüften Regeln anzeigen
          </Button>
        )}
      </details>

      <div className="mt-auto grid grid-cols-3 gap-2 pt-5">
        <Button
          type="button"
          className="min-w-0 px-2"
          disabled={isAnyMutationPending || !auditId}
          onClick={() => acceptMutation.mutate(actionInput)}
          data-testid="recommendation-accept"
        >
          {acceptMutation.isPending && PENDING}
          Annehmen
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-w-0 px-2"
          disabled={isAnyMutationPending || !auditId}
          onClick={() => skipMutation.mutate(actionInput)}
          data-testid="recommendation-skip"
        >
          {skipMutation.isPending && PENDING}
          Auslassen
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-w-0 px-2"
          disabled={isAnyMutationPending || !auditId}
          onClick={openDeferPicker}
          data-testid="recommendation-defer"
        >
          {deferMutation.isPending && PENDING}
          Verschieben
        </Button>
      </div>

      {isDeferOpen && (
        <div
          aria-labelledby="defer-dialog-title"
          aria-modal="true"
          className="bg-muted/50 mt-4 rounded-lg p-4"
          role="dialog"
        >
          <form className="space-y-3" onSubmit={submitDefer}>
            <h3 id="defer-dialog-title" className="text-sm font-semibold">
              Empfehlung verschieben
            </h3>
            <div>
              <label className="text-sm font-medium" htmlFor="defer-to-date">
                Verschieben auf
              </label>
              <input
                className="border-input bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                disabled={isAnyMutationPending}
                id="defer-to-date"
                min={minDeferDate}
                onChange={(event) => updateDeferDate(event.target.value)}
                type="date"
                value={deferDate}
                data-testid="recommendation-defer-date"
              />
            </div>
            {deferError ? (
              <p className="text-destructive text-sm" role="alert">
                {deferError}
              </p>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="submit"
                className="w-full"
                disabled={
                  isAnyMutationPending ||
                  !deferDate ||
                  deferDate <= effectiveDate
                }
                data-testid="recommendation-save-defer"
              >
                {deferMutation.isPending && PENDING}
                Verschiebedatum speichern
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isAnyMutationPending}
                onClick={() => setIsDeferOpen(false)}
              >
                Abbrechen
              </Button>
            </div>
          </form>
        </div>
      )}

      {children}
    </section>
  );
}
