"use client";

import { Lightbulb, TriangleAlert } from "lucide-react";

import { getReadinessZone } from "@acme/engine";
import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { TONE_TEXT } from "~/components/tone";
import { fmtNum } from "~/lib/format-number";

const zoneConfig: Record<string, { label: string; tone: Tone }> = {
  prime: { label: "Optimal", tone: "good" },
  high: { label: "Hoch", tone: "good" },
  moderate: { label: "Moderat", tone: "caution" },
  low: { label: "Niedrig", tone: "elevated" },
  poor: { label: "Schwach", tone: "concern" },
};

const MARKER: Record<Tone, string> = {
  good: "bg-good",
  caution: "bg-caution",
  elevated: "bg-elevated",
  concern: "bg-concern",
  info: "bg-info",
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
  explanation: string | null;
  confidence?: number | null;
  dataQuality?: DataQuality | null;
  doNotOverinterpret?: boolean | null;
  /** Where the score usually sits; null until there is a week of history. */
  usual?: { low: number; high: number } | null;
  isLoading?: boolean;
}

/** Zone boundaries of the 0–100 score, from the engine's getReadinessZone. */
const ZONE_STOPS = [20, 40, 60, 80];

/** The same three words the recommendation uses for its confidence. */
function confidenceWord(confidence: number): string {
  return confidence >= 0.8 ? "hoch" : confidence >= 0.5 ? "mittel" : "niedrig";
}

/**
 * The score as a mark on its 0–100 scale: zone boundaries ticked, the
 * athlete's usual range shaded behind it. The same figure as every other
 * measurement in the report — a scale shows where the next zone begins and
 * whether today is an ordinary day; a ring only shows how full it is.
 */
function ScoreScale({
  score,
  tone,
  usual,
}: {
  score: number;
  tone: Tone;
  usual: { low: number; high: number } | null;
}) {
  const at = (v: number) => `${Math.min(100, Math.max(0, v))}%`;
  return (
    <div aria-hidden className="mt-4">
      <div className="relative h-4">
        <div className="bg-muted-foreground/70 absolute inset-x-0 top-1/2 h-px" />
        {usual && (
          <div
            className="bg-range ring-primary/75 absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[2px] ring-1 ring-inset"
            style={{
              left: at(usual.low),
              width: `calc(${at(usual.high)} - ${at(usual.low)})`,
            }}
          />
        )}
        {[0, ...ZONE_STOPS, 100].map((stop) => (
          <span
            key={stop}
            className="bg-muted-foreground/70 absolute top-1/2 h-2.5 w-px -translate-y-1/2"
            style={{ left: `${stop}%` }}
          />
        ))}
        <span
          className={cn(
            "ring-card absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2",
            MARKER[tone],
          )}
          style={{ left: at(score) }}
        />
      </div>
      <div className="caption relative mt-1 h-4 tabular-nums">
        <span className="absolute left-0">0</span>
        {ZONE_STOPS.map((stop) => (
          <span
            key={stop}
            className="absolute -translate-x-1/2"
            style={{ left: `${stop}%` }}
          >
            {stop}
          </span>
        ))}
        <span className="absolute right-0">100</span>
      </div>
    </div>
  );
}

/**
 * Today's readiness: the score on its scale, the sentence that goes with it,
 * and how far to trust it. What feeds the score is `ReadinessDrivers`, kept
 * separate so that on a phone the recommendation can follow this directly.
 */
export function ReadinessCard({
  score,
  explanation,
  confidence,
  dataQuality,
  doNotOverinterpret,
  usual = null,
  isLoading,
}: ReadinessCardProps) {
  if (isLoading) {
    return (
      <section className="panel animate-pulse p-6" aria-busy="true">
        <div className="bg-muted h-4 w-32 rounded" />
        <div className="bg-muted mt-3 h-12 w-28 rounded" />
        <div className="bg-muted mt-4 h-2 rounded" />
        <div className="bg-muted mt-6 h-5 w-3/4 rounded" />
      </section>
    );
  }

  if (score === null) {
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

  // The zone follows from the score. A stored label can be stale — written
  // by an older scoring rule — and then contradicts the number beside it.
  const config = zoneConfig[getReadinessZone(score)] ?? zoneConfig.moderate!;
  const stale = dataQuality
    ? (
        [
          ["HRV", dataQuality.hrv],
          ["Schlaf", dataQuality.sleep],
          ["Ruhepuls", dataQuality.restingHr],
          ["Belastung", dataQuality.trainingLoad],
        ] as const
      ).filter(([, status]) => status !== "good")
    : [];

  return (
    <section className="panel p-5 sm:p-6" aria-labelledby="readiness-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="readiness-title" className="text-sm font-medium">
          Readiness
        </h2>
        {confidence != null && (
          <span className="caption">
            Konfidenz {confidenceWord(confidence)}
          </span>
        )}
      </div>

      <p className="mt-2 flex items-baseline gap-2">
        <span className="value text-5xl leading-none">{score}</span>
        <span className="text-muted-foreground text-sm">von 100</span>
        <span
          className={cn("ml-1 text-sm font-medium", TONE_TEXT[config.tone])}
        >
          {config.label}
        </span>
      </p>
      <ScoreScale score={score} tone={config.tone} usual={usual} />
      <p className="caption mt-1">
        {usual
          ? `Markiert: dein üblicher Bereich der letzten 28 Tage, ${fmtNum(usual.low, 0)}–${fmtNum(usual.high, 0)}.`
          : "Dein üblicher Bereich erscheint nach einer Woche mit Werten."}
      </p>

      {explanation && (
        <p className="mt-4 max-w-[60ch] text-lg leading-snug font-medium text-pretty">
          {explanation}
        </p>
      )}
      {stale.length > 0 && (
        <ul
          className="mt-2 flex flex-wrap gap-x-3 gap-y-1"
          aria-label="Datenlage"
        >
          {stale.map(([label, status]) => (
            <li key={label} className="caption">
              {label}{" "}
              <span className={TONE_TEXT[DQ[status].tone]}>
                {DQ[status].label}
              </span>
            </li>
          ))}
        </ul>
      )}

      {doNotOverinterpret && (
        <p className="text-caution mt-4 flex items-center gap-2 text-xs">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          Geringe Datensicherheit — den Wert heute nicht überbewerten.
        </p>
      )}
    </section>
  );
}

/** The four components the score is built from, and what to do with it. */
export function ReadinessDrivers({
  components,
  actionSuggestion,
}: {
  components: ReadinessComponent[];
  actionSuggestion: string | null;
}) {
  if (components.length === 0 && !actionSuggestion) return null;
  return (
    <section className="panel" aria-labelledby="drivers-title">
      <h2 id="drivers-title" className="px-5 pt-5 text-sm font-medium">
        Woraus sich der Wert ergibt
      </h2>
      {components.length > 0 && (
        <dl className="mt-2 grid grid-cols-2 lg:grid-cols-4">
          {components.map((c) => (
            <div key={c.label} className="min-w-0 border-b px-5 py-3">
              <dt className="caption">{c.label}</dt>
              <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                <span className="value text-xl">
                  {c.value != null ? Math.round(c.value) : "—"}
                </span>
                {c.verdict && (
                  <span className={cn("text-xs", c.tone && TONE_TEXT[c.tone])}>
                    {c.verdict}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {actionSuggestion && (
        <p className="flex gap-2.5 px-5 py-4 text-sm">
          <Lightbulb
            className="text-primary mt-0.5 size-4 shrink-0"
            aria-hidden
          />
          <span className="text-pretty">{actionSuggestion}</span>
        </p>
      )}
    </section>
  );
}
