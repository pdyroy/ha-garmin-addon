"use client";

import { Lightbulb, TriangleAlert } from "lucide-react";

import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { TONE_BG, TONE_TEXT } from "~/components/tone";

const zoneConfig: Record<string, { label: string; tone: Tone }> = {
  prime: { label: "Optimal", tone: "good" },
  high: { label: "Hoch", tone: "good" },
  moderate: { label: "Moderat", tone: "caution" },
  low: { label: "Niedrig", tone: "elevated" },
  poor: { label: "Schwach", tone: "concern" },
};

type DataQualityStatus = "good" | "missing" | "stale";

interface DataQuality {
  hrv: DataQualityStatus;
  sleep: DataQualityStatus;
  restingHr: DataQualityStatus;
  trainingLoad: DataQualityStatus;
}

const DQ: Record<DataQualityStatus, { tone: Tone; label: string }> = {
  good: { tone: "good", label: "aktuell" },
  stale: { tone: "caution", label: "veraltet" },
  missing: { tone: "concern", label: "fehlt" },
};

export interface ReadinessComponent {
  label: string;
  /** 0–100, higher is better. */
  value: number | null;
  tone?: Tone;
  verdict?: string;
}

interface ReadinessCardProps {
  score: number | null;
  zone: string | null;
  explanation: string | null;
  confidence?: number | null;
  dataQuality?: DataQuality | null;
  actionSuggestion?: string | null;
  doNotOverinterpret?: boolean | null;
  components?: ReadinessComponent[];
  isLoading?: boolean;
}

const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;

function ScoreRing({ score, tone }: { score: number; tone: Tone }) {
  return (
    <div className="relative size-36 shrink-0">
      <svg className="size-full -rotate-90" viewBox="0 0 120 120" aria-hidden>
        <circle
          cx="60"
          cy="60"
          r={RING_R}
          fill="none"
          strokeWidth="9"
          className="stroke-muted"
        />
        <circle
          cx="60"
          cy="60"
          r={RING_R}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(Math.min(100, Math.max(0, score)) / 100) * RING_C} ${RING_C}`}
          className={cn(
            "ease-out-quart transition-[stroke-dasharray] duration-700",
            TONE_TEXT[tone],
          )}
          stroke="currentColor"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold tracking-tight tabular-nums">
          {score}
        </span>
        <span className="text-muted-foreground text-xs">von 100</span>
      </div>
    </div>
  );
}

/**
 * Today's readiness: the score, why, how sure we are, and what feeds it.
 * The panel itself stays neutral — colour is reserved for the ring, the zone
 * badge and the component meters, where it carries meaning.
 */
export function ReadinessCard({
  score,
  zone,
  explanation,
  confidence,
  dataQuality,
  actionSuggestion,
  doNotOverinterpret,
  components = [],
  isLoading,
}: ReadinessCardProps) {
  if (isLoading) {
    return (
      <section className="panel animate-pulse p-6" aria-busy="true">
        <div className="flex items-center gap-6">
          <div className="bg-muted size-36 shrink-0 rounded-full" />
          <div className="flex-1 space-y-3">
            <div className="bg-muted h-4 w-32 rounded" />
            <div className="bg-muted h-5 w-3/4 rounded" />
            <div className="bg-muted h-4 w-1/2 rounded" />
          </div>
        </div>
      </section>
    );
  }

  if (score === null || zone === null) {
    return (
      <section className="panel p-6">
        <h2 className="font-medium">Noch keine Readiness</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Sobald Schlaf, HRV und Ruhepuls einer Nacht synchronisiert sind, steht
          hier dein Tageswert. Verbinde Garmin unter Einstellungen, falls noch
          nicht geschehen.
        </p>
      </section>
    );
  }

  const config = zoneConfig[zone] ?? zoneConfig.moderate!;
  const confidencePct =
    confidence != null ? Math.round(confidence * 100) : null;
  const dq = dataQuality
    ? ([
        ["HRV", dataQuality.hrv],
        ["Schlaf", dataQuality.sleep],
        ["Ruhepuls", dataQuality.restingHr],
        ["Belastung", dataQuality.trainingLoad],
      ] as const)
    : [];

  return (
    <section className="panel p-5 sm:p-6" aria-labelledby="readiness-title">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        <ScoreRing score={score} tone={config.tone} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="readiness-title" className="text-sm font-medium">
              Readiness
            </h2>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                TONE_BG[config.tone],
                TONE_TEXT[config.tone],
              )}
            >
              {config.label}
            </span>
            {confidencePct != null && (
              <span className="text-muted-foreground text-xs tabular-nums">
                · {confidencePct} % Konfidenz
              </span>
            )}
          </div>
          {explanation && (
            <p className="mt-2 text-lg leading-snug font-medium text-pretty">
              {explanation}
            </p>
          )}
          {dq.length > 0 && (
            <ul
              className="mt-3 flex flex-wrap gap-x-3 gap-y-1"
              aria-label="Datenlage"
            >
              {dq.map(([label, status]) => (
                <li
                  key={label}
                  className="text-muted-foreground flex items-center gap-1.5 text-xs"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full",
                      TONE_TEXT[DQ[status].tone],
                      "bg-current",
                    )}
                  />
                  {label}
                  {status !== "good" && (
                    <span className={TONE_TEXT[DQ[status].tone]}>
                      {DQ[status].label}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {doNotOverinterpret && (
        <p className="bg-caution/10 text-caution mt-4 flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          Geringe Datensicherheit — den Wert heute nicht überbewerten.
        </p>
      )}

      {components.length > 0 && (
        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-5 lg:grid-cols-4">
          {components.map((c) => (
            <div key={c.label} className="min-w-0">
              <dt className="text-muted-foreground flex items-baseline justify-between gap-2 text-xs">
                <span>{c.label}</span>
                {c.verdict && (
                  <span className={cn("truncate", c.tone && TONE_TEXT[c.tone])}>
                    {c.verdict}
                  </span>
                )}
              </dt>
              <dd className="mt-1">
                <span className="text-xl font-semibold tabular-nums">
                  {c.value != null ? Math.round(c.value) : "—"}
                </span>
                <div
                  className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full"
                  aria-hidden
                >
                  <div
                    className={cn(
                      "ease-out-quart h-full rounded-full transition-[width] duration-500",
                      c.tone ? `bg-current ${TONE_TEXT[c.tone]}` : "bg-primary",
                    )}
                    style={{
                      width: `${Math.min(100, Math.max(0, c.value ?? 0))}%`,
                    }}
                  />
                </div>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {actionSuggestion && (
        <p className="bg-muted/60 mt-5 flex gap-2.5 rounded-lg px-3.5 py-3 text-sm">
          <Lightbulb
            className="text-primary mt-0.5 size-4 shrink-0"
            aria-hidden
          />
          <span>{actionSuggestion}</span>
        </p>
      )}
    </section>
  );
}
