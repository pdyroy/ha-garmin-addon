"use client";

import { useQuery } from "@tanstack/react-query";

import type { PopulationComparison } from "@acme/engine";
import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { RangeBar } from "~/components/range-bar";
import { TONE_TEXT } from "~/components/tone";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { SectionHeader } from "./info-button";

const SEX_GROUP = {
  male: "Männer",
  female: "Frauen",
  pooled: "Erwachsenen",
} as const;

/**
 * A value as a percentile of its reference group: the percentile, what it
 * means in a sentence, and the value drawn against the middle half of the
 * group. A position, not a verdict — pass a `tone` only where the metric
 * has a better end.
 */
export function PercentileFigure({
  comparison: c,
  value,
  format,
  predicate,
  tone,
}: {
  comparison: PopulationComparison;
  value: number;
  /** Formats a value on the bar's scale, without its unit. */
  format: (v: number) => string;
  /** Completes "44 % der Männer in deinem Alter …", e.g. "schlafen kürzer". */
  predicate: string;
  tone?: Tone;
}) {
  // The source prints nothing beyond its outer percentiles.
  const atLow = c.percentile <= c.bounds[0];
  const atHigh = c.percentile >= c.bounds[1];
  const group = !c.group.bySex
    ? "Vergleichsgruppe"
    : c.group.byAge
      ? `${SEX_GROUP[c.method]} in deinem Alter`
      : `${SEX_GROUP[c.method]} der Vergleichsgruppe`;

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className={cn("text-5xl font-bold", tone && TONE_TEXT[tone])}>
          {atLow ? "≤ " : atHigh ? "≥ " : ""}
          {c.percentile}.
        </p>
        <p className="text-muted-foreground text-sm">Perzentil</p>
      </div>
      <p className="mt-2 text-sm">
        {atLow ? "Höchstens " : atHigh ? "Mindestens " : ""}
        {c.percentile} % der {group} {predicate}.
      </p>
      <RangeBar
        className="mt-3"
        value={value}
        min={c.reference.low}
        max={c.reference.high}
        range={{ low: c.reference.p25, high: c.reference.p75 }}
        tone={tone}
        label={`${format(value)}, ${c.percentile}. Perzentil; mittlere Hälfte der Vergleichsgruppe ${format(c.reference.p25)} bis ${format(c.reference.p75)}`}
      />
      <p className="caption mt-1 flex justify-between gap-3 tabular-nums">
        <span>
          {c.bounds[0]} %: {format(c.reference.low)}
        </span>
        <span>
          mittlere Hälfte {format(c.reference.p25)}–{format(c.reference.p75)}
        </span>
        <span>
          {c.bounds[1]} %: {format(c.reference.high)}
        </span>
      </p>
    </>
  );
}

const METRICS = {
  restingHr: {
    unit: "bpm",
    digits: 0,
    predicate: "haben einen niedrigeren Ruhepuls",
    group:
      "Fenland-Studie, 10.865 Erwachsene aus englischen Hausarztlisten, 29–65 Jahre, nach Geschlecht, nicht nach Alter",
    info: "Ordnet deinen mittleren Ruhepuls der letzten 30 Tage in eine Bevölkerungsstichprobe ein. Das Perzentil ist der Anteil der Vergleichsgruppe mit einem niedrigeren Ruhepuls — eine Position, kein Urteil: ein niedriger Ruhepuls geht meist mit guter Ausdauer einher, kann aber auch andere Gründe haben. Quelle: Gonzales TI et al. Resting heart rate is a population-level biomarker of cardiorespiratory fitness: The Fenland Study. PLoS One 2023;18(5):e0285272 — 10.865 Erwachsene (Jahrgänge 1950–1975) aus Hausarztlisten in Cambridgeshire, ohne Betablocker; Brust-EKG über sechs Tage und Nächte, gewertet wird das Tagesminimum (dreißigstniedrigste Minute je 24 Stunden), gemittelt über die Tage. Das entspricht Garmins Ruhepuls (niedrigstes 30-Minuten-Mittel des Tages) und liegt rund 9 Schläge unter dem Puls derselben Personen in der Praxis — deshalb kein Vergleich mit Klinikwerten. Grenzen: Die Studie nennt nur Mittelwert und Streuung je Geschlecht (Männer 55,2 ± 6,7, Frauen 58,4 ± 6,6); die Perzentile setzen eine Normalverteilung voraus. Nicht nach Alter aufgeteilt, Teilnahmequote 27 %.",
  },
  hrv: {
    unit: "ms",
    digits: 0,
    predicate: "haben eine niedrigere HRV",
    group:
      "21.604 WHOOP-Nutzer, 20–79 Jahre, nach Alter und Geschlecht — sportlicher als die Gesamtbevölkerung",
    info: "Ordnet deine mittlere Nacht-HRV der letzten 30 Tage in eine Vergleichsgruppe deines Alters und Geschlechts ein. Das Perzentil ist der Anteil mit einer niedrigeren HRV. HRV ist stark veranlagt und sinkt mit dem Alter; der Vergleich mit anderen sagt deshalb weniger als dein eigener Verlauf. Quelle: Grosicki GJ et al. Heart rate variability coefficient of variation during sleep as a digital biomarker that reflects behavior and varies by age and sex. Am J Physiol Heart Circ Physiol 2026;330(1):H187–H199, Tabelle S1 — 21.604 Nutzer, RMSSD am Handgelenk im Schlaf, je Person das 7-Tage-Mittel über 13 Wochen. Garmins HRV-Wochenmittel ist dieselbe Größe. Grenzen: Abonnenten eines Erholungs-Wearables mit 91 lückenlosen Tagen, also fitter als der Durchschnitt — dein Perzentil fiele in der Gesamtbevölkerung eher höher aus. WHOOP gewichtet den Tiefschlaf, Garmin mittelt die ganze Nacht. Die Tabelle endet beim 10. und beim 90. Perzentil; die Gruppe 70–79 ist klein.",
  },
  sleep: {
    unit: "h",
    digits: 1,
    predicate: "schlafen kürzer",
    group:
      "116.879 Nutzer eines Schlafsensors in 41 Ländern, alle Erwachsenen zusammen — grobe Einordnung",
    info: "Ordnet deine mittlere Schlafdauer der letzten 30 Tage grob ein. Das Perzentil ist der Anteil der Vergleichsgruppe, der kürzer schläft — eine Position, kein Urteil: länger ist nicht automatisch besser. Quelle: Scott H et al. Variations in sleep duration and timing. Sleep 2025;48(9):zsaf099, Tabelle 1 — 116.879 Nutzer eines Sensors unter der Matratze (Withings), je Person das Mittel über mindestens 28 Nächte. Die Studie nennt Anteile je Stunde (unter 6 h: 11,7 %, 6–7 h: 32,7 %, 7–8 h: 41,4 %, 8–9 h: 12,0 %, über 9 h: 2,2 %); dazwischen wird linear gelesen. Warum diese Quelle: Was ein Gerät als Schlaf zählt, unterscheidet sich je nach Verfahren um mehr als eine Stunde. Dieser Sensor misst rund 30 Minuten mehr als das Schlaflabor, eine Garmin-Uhr rund 38 Minuten (Schyvens et al., Sleep Adv 2025) — gleiche Richtung, gleiche Größe. Grenzen: die gröbste der Vergleichstabellen. Nicht nach Alter oder Geschlecht aufgeteilt (77 % Männer, im Mittel 49 Jahre), Käufer eines Schlafsensors. Lies die Zahl auf etwa zehn Punkte genau.",
  },
} as const;

/**
 * One of the athlete's habitual values against the general population —
 * Ruhepuls on Vitalwerte, HRV on its page, Schlafdauer on Schlaf. Renders
 * nothing while there are too few days or no age in the profile.
 */
export function PopulationCompare({
  metric,
  className,
}: {
  metric: keyof typeof METRICS;
  className?: string;
}) {
  const trpc = useTRPC();
  const { data } = useQuery(trpc.vitals.getPopulationReference.queryOptions());
  const result = data?.[metric];
  if (!data || !result) return null;

  const { unit, digits, predicate, group, info } = METRICS[metric];
  const format = (v: number) => fmtNum(v, digits);

  return (
    <div className={cn("panel p-4", className)}>
      <SectionHeader
        title="Vergleich mit der Bevölkerung"
        info={info}
        className="mb-3"
      />
      <PercentileFigure
        comparison={result}
        value={result.value}
        format={format}
        predicate={predicate}
      />
      <p className="caption mt-3">
        Dein Mittel der letzten {data.windowDays} Tage: {format(result.value)}{" "}
        {unit} aus {result.days} Messtagen. Vergleichsgruppe: {group}.
      </p>
    </div>
  );
}
