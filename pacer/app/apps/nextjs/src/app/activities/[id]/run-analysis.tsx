"use client";

import type { RouterOutputs } from "@acme/api";
import { cn } from "@acme/ui";

import type { Tone } from "~/components/tone";
import { RangeBar } from "~/components/range-bar";
import { TONE_TEXT } from "~/components/tone";
import { fmtClock, fmtDelta, fmtInt, fmtNum } from "~/lib/format-number";

type Detail = NonNullable<RouterOutputs["activity"]["getDetail"]>;

const EFFORT_LABELS: Record<number, string> = {
  400: "400 m",
  1000: "1 km",
  1609.34: "1 Meile",
  3000: "3 km",
  5000: "5 km",
  10000: "10 km",
  21097.5: "Halbmarathon",
  42195: "Marathon",
};

export function effortLabel(distanceM: number): string {
  return EFFORT_LABELS[distanceM] ?? `${fmtNum(distanceM / 1000, 1)} km`;
}

const pace = (secPerKm: number | null | undefined) =>
  secPerKm == null ? "—" : `${fmtClock(secPerKm)} /km`;

/** Metres per minute per heartbeat — see activity.runOverview. */
const efficiency = (paceSecPerKm: number, hr: number) =>
  60_000 / paceSecPerKm / hr;

function decouplingVerdict(pct: number): { text: string; tone: Tone } {
  if (pct < 5) return { text: "stabil", tone: "good" };
  if (pct < 10) return { text: "erhöht", tone: "caution" };
  return { text: "deutlich", tone: "elevated" };
}

/**
 * What the recorded stream says about one run: how it compares with runs of
 * the same length, how well pace and pulse held together, every kilometre,
 * and the fastest stretches inside it.
 */
export function RunAnalysis({ activity }: { activity: Detail }) {
  const { analysis, similar } = activity;

  // This run against runs of a similar distance, on the report's range bar.
  // The others are only known by their summary, so this run is compared by
  // its summary too — its moving pace from the stream would win unfairly
  // against runs whose stops are still in their time.
  const thisPace =
    activity.distanceMeters && activity.distanceMeters > 0
      ? (activity.durationMinutes * 60) / (activity.distanceMeters / 1000)
      : null;
  const comparisons: {
    label: string;
    value: number;
    text: string;
    others: number[];
    format: (v: number) => string;
    lowerIsBetter: boolean;
  }[] = [];
  if (thisPace != null && similar.length >= 3) {
    comparisons.push({
      label: "Pace",
      value: thisPace,
      text: pace(thisPace),
      others: similar.map((s) => s.paceSecPerKm),
      format: fmtClock,
      lowerIsBetter: true,
    });
    const withHr = similar.filter((s) => s.avgHr != null);
    if (activity.avgHr != null && withHr.length >= 3) {
      comparisons.push({
        label: "Ø Puls",
        value: activity.avgHr,
        text: `${activity.avgHr} bpm`,
        others: withHr.map((s) => s.avgHr!),
        format: (v) => String(Math.round(v)),
        lowerIsBetter: true,
      });
      comparisons.push({
        label: "Aerobe Effizienz",
        value: efficiency(thisPace, activity.avgHr),
        text: `${fmtNum(efficiency(thisPace, activity.avgHr), 2)} m/Schlag`,
        others: withHr.map((s) => efficiency(s.paceSecPerKm, s.avgHr!)),
        format: (v) => fmtNum(v, 2),
        lowerIsBetter: false,
      });
    }
  }

  if (!analysis && comparisons.length === 0) {
    return (
      <section className="panel p-5">
        <h2 className="text-sm font-medium">Laufanalyse</h2>
        <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm text-pretty">
          Für diesen Lauf liegt keine Aufzeichnung im Sekundentakt vor — Splits,
          Entkopplung und beste Abschnitte lassen sich daraus nicht berechnen.
          Der Verlauf wird nur für die letzten Wochen synchronisiert
          (Add-on-Option <code>activity_detail_days</code>).
        </p>
      </section>
    );
  }

  const splits = analysis?.splits ?? [];
  const full = splits.filter((s) => s.distanceM >= 999);
  const fastest = Math.min(...full.map((s) => s.paceSecPerKm));
  const slowest = Math.max(...full.map((s) => s.paceSecPerKm));
  const hasGap = splits.some((s) => s.gapSecPerKm != null);
  const hasHr = splits.some((s) => s.avgHr != null);
  const hasCadence = splits.some((s) => s.cadence != null);

  const figures: {
    label: string;
    value: string;
    note?: string;
    tone?: Tone;
  }[] = [];
  if (analysis) {
    figures.push({
      label: "Bewegungszeit",
      value: fmtClock(analysis.movingSeconds),
      note: "ohne Standzeiten",
    });
    if (analysis.gapSecPerKm != null) {
      figures.push({
        label: "Steigungsbereinigte Pace",
        value: pace(analysis.gapSecPerKm),
        note:
          analysis.elevGainM != null
            ? `${fmtInt(analysis.elevGainM)} m Anstieg eingerechnet`
            : undefined,
      });
    }
    if (analysis.decouplingPct != null) {
      const verdict = decouplingVerdict(analysis.decouplingPct);
      figures.push({
        label: "Entkopplung Pace : Puls",
        value: `${fmtDelta(analysis.decouplingPct, 1)} %`,
        note: `${verdict.text} · Puls ${fmtDelta(analysis.hrDriftBpm, 0)} bpm in der zweiten Hälfte`,
        tone: verdict.tone,
      });
    }
    if (analysis.splitPct != null) {
      const even = Math.abs(analysis.splitPct) < 0.5;
      figures.push({
        label: "Zweite Hälfte",
        value: even
          ? "gleichmäßig"
          : `${fmtNum(Math.abs(analysis.splitPct), 1)} % ${analysis.splitPct < 0 ? "schneller" : "langsamer"}`,
        note: even
          ? "beide Hälften im selben Tempo"
          : analysis.splitPct < 0
            ? "negativer Split"
            : "positiver Split",
      });
    }
    if (analysis.paceVariabilityPct != null) {
      figures.push({
        label: "Tempostreuung",
        value: `${fmtNum(analysis.paceVariabilityPct, 1)} %`,
        note: "zwischen den Kilometern",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {figures.length > 0 && (
          <section className="panel">
            <h2 className="px-5 pt-5 text-sm font-medium">Laufanalyse</h2>
            <dl className="mt-2 divide-y">
              {figures.map((f) => (
                <div
                  key={f.label}
                  className="flex items-baseline justify-between gap-4 px-5 py-2.5"
                >
                  <dt className="text-sm">
                    {f.label}
                    {f.note && <span className="caption block">{f.note}</span>}
                  </dt>
                  <dd
                    className={cn(
                      "value shrink-0",
                      f.tone && TONE_TEXT[f.tone],
                    )}
                  >
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
            {analysis?.decouplingPct == null && analysis && (
              <p className="caption border-t px-5 py-3">
                Entkopplung wird ab 20 Minuten mit durchgehender Pulsmessung
                berechnet.
              </p>
            )}
          </section>
        )}

        {comparisons.length > 0 && (
          <section className="panel">
            <div className="px-5 pt-5">
              <h2 className="text-sm font-medium">
                Im Vergleich zu ähnlichen Läufen
              </h2>
              <p className="caption mt-0.5">
                {similar.length} Läufe mit ±15 % Distanz aus den zwölf Monaten
                davor
              </p>
            </div>
            <table className="mt-2 w-full text-sm">
              <tbody className="divide-y">
                {comparisons.map((c) => {
                  const lo = Math.min(...c.others);
                  const hi = Math.max(...c.others);
                  const sorted = [...c.others].sort((a, b) => a - b);
                  const q = (p: number) =>
                    sorted[Math.round(p * (sorted.length - 1))]!;
                  const better = c.lowerIsBetter
                    ? c.others.filter((o) => o < c.value).length
                    : c.others.filter((o) => o > c.value).length;
                  return (
                    <tr key={c.label}>
                      <th
                        scope="row"
                        className="py-2.5 pl-5 text-left font-normal"
                      >
                        {c.label}
                        <span className="caption block">
                          Platz {better + 1} von {c.others.length + 1}
                        </span>
                      </th>
                      <td className="value px-3 py-2.5 text-right whitespace-nowrap">
                        {c.text}
                      </td>
                      <td className="w-[40%] py-2.5 pr-5">
                        <RangeBar
                          value={c.value}
                          min={Math.min(lo, c.value)}
                          max={Math.max(hi, c.value)}
                          range={{ low: q(0.25), high: q(0.75) }}
                          label={`${c.label} ${c.text}; ähnliche Läufe ${c.format(lo)} bis ${c.format(hi)}`}
                        />
                        <span className="caption flex justify-between tabular-nums">
                          <span>{c.format(lo)}</span>
                          <span>{c.format(hi)}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="caption border-t px-5 py-3">
              Markiert: die mittlere Hälfte der Vergleichsläufe.
            </p>
          </section>
        )}
      </div>

      {splits.length > 0 && (
        <section className="panel">
          <h2 className="px-5 pt-5 text-sm font-medium">Kilometer</h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="caption border-b text-right">
                  <th className="py-2 pl-5 text-left font-normal">km</th>
                  <th className="px-3 py-2 font-normal">Pace</th>
                  <th className="w-[30%] py-2 font-normal" aria-hidden />
                  {hasGap && (
                    <th className="px-3 py-2 font-normal">Bereinigt</th>
                  )}
                  {hasHr && <th className="px-3 py-2 font-normal">Puls</th>}
                  {hasCadence && (
                    <th className="hidden px-3 py-2 font-normal sm:table-cell">
                      Kadenz
                    </th>
                  )}
                  {hasGap && (
                    <th className="py-2 pr-5 pl-3 font-normal">Höhe</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y">
                {splits.map((split) => {
                  const partial = split.distanceM < 999;
                  // Bar length by speed, so the fastest kilometre is the
                  // longest bar; scaled between the slowest and the fastest.
                  const share =
                    slowest > fastest
                      ? (slowest - split.paceSecPerKm) / (slowest - fastest)
                      : 1;
                  return (
                    <tr key={split.index} className="text-right tabular-nums">
                      <td className="py-2 pl-5 text-left">
                        {partial
                          ? fmtNum(split.index - 1 + split.distanceM / 1000, 1)
                          : split.index}
                      </td>
                      <td className="value px-3 py-2">
                        {fmtClock(split.paceSecPerKm)}
                      </td>
                      <td className="py-2" aria-hidden>
                        {!partial && (
                          <div
                            className={cn(
                              "h-2 rounded-[2px]",
                              split.paceSecPerKm === fastest
                                ? "bg-primary"
                                : "bg-range",
                            )}
                            style={{
                              width: `${35 + 65 * Math.min(1, Math.max(0, share))}%`,
                            }}
                          />
                        )}
                      </td>
                      {hasGap && (
                        <td className="text-muted-foreground px-3 py-2">
                          {split.gapSecPerKm != null
                            ? fmtClock(split.gapSecPerKm)
                            : "—"}
                        </td>
                      )}
                      {hasHr && (
                        <td className="px-3 py-2">
                          {split.avgHr != null ? Math.round(split.avgHr) : "—"}
                        </td>
                      )}
                      {hasCadence && (
                        <td className="hidden px-3 py-2 sm:table-cell">
                          {split.cadence != null
                            ? Math.round(split.cadence)
                            : "—"}
                        </td>
                      )}
                      {hasGap && (
                        <td className="text-muted-foreground py-2 pr-5 pl-3 whitespace-nowrap">
                          +{Math.round(split.elevGainM)} / −
                          {Math.round(split.elevLossM)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {analysis && analysis.bestEfforts.length > 0 && (
        <section className="panel">
          <div className="px-5 pt-5">
            <h2 className="text-sm font-medium">Schnellste Abschnitte</h2>
            <p className="caption mt-0.5">
              Die beste Zeit über jede Distanz, irgendwo in diesem Lauf —
              Standzeiten dazwischen zählen mit
            </p>
          </div>
          <table className="mt-2 w-full text-sm">
            <tbody className="divide-y">
              {analysis.bestEfforts.map((effort) => (
                <tr key={effort.distanceM}>
                  <th scope="row" className="py-2.5 pl-5 text-left font-normal">
                    {effortLabel(effort.distanceM)}
                  </th>
                  <td className="value px-3 py-2.5 text-right">
                    {fmtClock(effort.seconds)}
                  </td>
                  <td className="text-muted-foreground py-2.5 pr-5 text-right tabular-nums">
                    {pace(effort.seconds / (effort.distanceM / 1000))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
