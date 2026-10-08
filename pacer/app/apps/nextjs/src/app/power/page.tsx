"use client";

// Power Curves & Critical Power Analytics
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Zap } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@acme/ui";

import { PageShell } from "~/components/page-shell";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";
import { SectionHeader } from "../_components/info-button";

/* ─────────────── helpers ─────────────── */

function fmtDuration(min: number) {
  if (min < 60) return `${min} Min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

/** W' depletion remaining (kJ) at time t (seconds) above CP */
function wPrimeRemaining(
  wPrimeKj: number,
  cp: number,
  power: number,
  t: number,
): number {
  return Math.max(0, wPrimeKj - ((power - cp) * t) / 1000);
}

/* ─────────────── types ─────────────── */

interface AdvancedMetric {
  cp?: number | null;
  wPrime?: number | null;
  mFtp?: number | null;
}

interface ActivityData {
  id: string;
  sportType?: string | null;
  durationMinutes?: number | null;
  avgPower?: number | null;
  normalizedPower?: number | null;
  startedAt?: Date | string | null;
}

/* ─────────────── page ─────────────── */

export default function PowerPage() {
  const trpc = useTRPC();

  const latest = useQuery(trpc.advancedMetrics.getLatest.queryOptions());
  const activities = useQuery(trpc.activity.list.queryOptions({ days: 90 }));

  const metric = latest.data as AdvancedMetric | null | undefined;
  const cp = metric?.cp ?? null;
  const wPrime = metric?.wPrime ?? null; // in kJ
  const mFtp = metric?.mFtp ?? null;

  /* ── Power-Duration Curve data ── */
  const DURATION_BUCKETS = [1, 5, 10, 20, 30, 60];

  const pdCurveData = useMemo(() => {
    const acts = (activities.data ?? []) as ActivityData[];
    return DURATION_BUCKETS.map((bucket) => {
      const relevant = acts.filter((a) => {
        const dur = a.durationMinutes ?? 0;
        return dur >= bucket * 0.8 && dur <= bucket * 1.2;
      });
      const powers = relevant
        .map((a) => a.normalizedPower ?? a.avgPower ?? 0)
        .filter((p) => p > 0);
      const best = powers.length > 0 ? Math.max(...powers) : null;
      return { label: fmtDuration(bucket), power: best, cp: cp };
    });
  }, [activities.data, cp]);

  /* ── W' Depletion Curves ── */
  const DEPLETION_COLORS = [
    "var(--concern)",
    "var(--elevated)",
    "var(--caution)",
    "var(--info)",
  ];
  const wPrimeData = useMemo(() => {
    if (!cp || !wPrime) return [];
    const fractions = [1.05, 1.1, 1.2, 1.5];
    const maxTime = 1200; // 20 minutes
    const steps = 20;
    return fractions.map((frac, i) => {
      const power = cp * frac;
      const limitSec = (wPrime * 1000) / (power - cp);
      const end = Math.min(limitSec, maxTime);
      const points = Array.from({ length: steps + 1 }, (_, k) => {
        const t = (end * k) / steps;
        return {
          t: Math.round(t),
          remaining: wPrimeRemaining(wPrime, cp, power, t),
        };
      });
      return {
        key: `${Math.round(frac * 100)}%`,
        label: `${Math.round(frac * 100)}% CP (${Math.round(power)}W)`,
        points,
        color: DEPLETION_COLORS[i] ?? "#888",
      };
    });
  }, [cp, wPrime]);

  /* ── Recent power activities ── */
  const powerActivities = useMemo(() => {
    const acts = (activities.data ?? []) as ActivityData[];
    return acts.filter((a) => (a.avgPower ?? 0) > 0).slice(0, 10);
  }, [activities.data]);

  const hasCpData = cp != null && wPrime != null;

  // No power meter detected: every query returned successfully without any
  // power-bearing data. Render a single explainer rather than three empty-
  // state cards. We require both queries to have resolved successfully —
  // an error from either should not be silently re-labelled as "no power
  // meter". On error we fall through to the original sections which have
  // their own loading / error rendering.
  const hasAnyPowerData =
    hasCpData ||
    powerActivities.length > 0 ||
    pdCurveData.some((d) => d.power != null);
  const queriesSettledOk =
    latest.isSuccess &&
    activities.isSuccess &&
    !latest.isError &&
    !activities.isError;
  const showNoPowerMeterHero = queriesSettledOk && !hasAnyPowerData;

  return (
    <PageShell density="data">
      <div className="space-y-4">
        {/* ── Header ── */}
        <div>
          <h1 className="page-title">Power &amp; CP-Analyse</h1>
          <p className="text-muted-foreground text-sm">
            Critical Power · W&apos; · Power-Duration-Kurve
          </p>
        </div>

        {/* ── No power-meter hero (single explainer, replaces empty sections) ── */}
        {showNoPowerMeterHero ? (
          <div className="bg-card rounded-2xl border p-6 text-center">
            <Zap
              className="text-muted-foreground mx-auto mb-3 size-9"
              aria-hidden
            />
            <h2 className="mb-2 text-lg font-semibold">
              Leistungsmesser erforderlich
            </h2>
            <p className="text-muted-foreground mx-auto max-w-sm text-sm">
              Power &amp; CP-Analyse schätzt Critical Power, W&apos; und die
              Power-Duration-Kurve aus Workouts, die mit einem Leistungsmesser
              aufgezeichnet wurden.
            </p>
            <p className="text-muted-foreground mx-auto mt-3 max-w-sm text-xs">
              Kompatible Quellen sind Rad-Leistungsmesser (Garmin Rally, Stages,
              Favero), Smart-Trainer und Lauf-Power-Pods (Stryd, COROS POD 2,
              Garmin HRM-Pro). Verbinde einen davon mit deinem Garmin und
              absolviere ein paar Fahrten oder Läufe &mdash; diese Seite füllt
              sich dann automatisch.
            </p>
          </div>
        ) : (
          <>
            {/* ── CP Summary ── */}
            <div className="bg-card rounded-2xl border p-4">
              <SectionHeader
                title="Critical-Power-Zusammenfassung"
                info="Critical Power (CP) ist die höchste dauerhaft haltbare Leistung. W' (W-prime) ist die anaerobe Arbeitskapazität oberhalb von CP in kJ. mFTP ≈ 95 % CP. Methode: 3-Parameter-CP-Modell aus Bestleistungen unterschiedlicher Dauer."
                className="mb-3"
              />
              {latest.isLoading ? (
                <div className="grid-metrics">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="bg-muted h-16 animate-pulse rounded-xl"
                    />
                  ))}
                </div>
              ) : hasCpData ? (
                <div className="grid-metrics">
                  <div className="bg-secondary/40 rounded-xl p-3 text-center">
                    <p className="text-info text-xl font-bold">
                      {Math.round(cp)}W
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      Critical Power
                    </p>
                  </div>
                  <div className="bg-secondary/40 rounded-xl p-3 text-center">
                    <p className="text-chart-4 text-xl font-bold">
                      {fmtNum(wPrime, 1)}kJ
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      W&apos;
                    </p>
                  </div>
                  <div className="bg-secondary/40 rounded-xl p-3 text-center">
                    <p className="text-good text-xl font-bold">
                      {mFtp != null
                        ? `${Math.round(mFtp)}W`
                        : `${Math.round(cp * 0.95)}W`}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">mFTP</p>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground py-4 text-center text-sm">
                  Nicht genug Leistungsdaten — absolviere 3+ Workouts mit einem
                  Leistungsmesser
                </p>
              )}
            </div>

            {/* ── Power-Duration Curve ── */}
            <div className="bg-card rounded-2xl border p-4">
              <SectionHeader
                title="Power-Duration-Kurve"
                info="Beste Leistung je Dauer aus den letzten 90 Tagen. Nutzt Normalized Power, sofern verfügbar. Jeder Punkt ist die höchste Leistung aus Aktivitäten mit passender Dauer ±20 %."
                className="mb-3"
              />
              {activities.isLoading ? (
                <div className="bg-muted h-48 animate-pulse rounded-lg" />
              ) : pdCurveData.some((d) => d.power != null) ? (
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart
                    data={pdCurveData}
                    margin={{ top: 5, right: 5, left: -10, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border)"
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    />
                    <YAxis
                      tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                      width={40}
                      unit="W"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--popover)",
                        color: "var(--popover-foreground)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                      formatter={(v: unknown) => `${Math.round(Number(v))} W`}
                    />
                    <Line
                      type="monotone"
                      dataKey="power"
                      stroke="var(--elevated)"
                      strokeWidth={2}
                      dot={{ fill: "var(--elevated)", r: 4 }}
                      connectNulls
                      name="Beste Leistung"
                    />
                    {cp != null && (
                      <Line
                        type="monotone"
                        dataKey="cp"
                        stroke="var(--info)"
                        strokeWidth={1.5}
                        strokeDasharray="6 3"
                        dot={false}
                        name="CP"
                      />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p className="text-muted-foreground py-8 text-center text-sm">
                  Noch keine Leistungsdaten — absolviere Fahrten/Läufe mit einem
                  Leistungsmesser.
                </p>
              )}
            </div>

            {/* ── W' Depletion Chart ── */}
            {hasCpData && wPrimeData.length > 0 && (
              <div className="bg-card rounded-2xl border p-4">
                <SectionHeader
                  title="W′-Depletion-Modell"
                  info="Wie schnell W' oberhalb von CP bei verschiedenen Intensitäten aufgebraucht wird. Formel: t_lim = W' / (Leistung − CP). Bei 150 % CP ist W' innerhalb von Sekunden aufgebraucht. Nützlich zum Pacing von Intervallen. Quelle: Monod & Scherrer (1965), Morton (1996)."
                  className="mb-3"
                />
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart margin={{ top: 5, right: 5, left: -5, bottom: 0 }}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border)"
                    />
                    <XAxis
                      type="number"
                      dataKey="t"
                      name="Zeit"
                      unit="s"
                      tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                      allowDuplicatedCategory={false}
                    />
                    <YAxis
                      tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                      width={36}
                      unit="kJ"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--popover)",
                        color: "var(--popover-foreground)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                      formatter={(v: unknown) => `${fmtNum(Number(v), 1)} kJ`}
                      labelFormatter={(label) => `Zeit: ${label}s`}
                    />
                    {wPrimeData.map((series) => (
                      <Line
                        key={series.key}
                        data={series.points}
                        type="monotone"
                        dataKey="remaining"
                        stroke={series.color}
                        strokeWidth={2}
                        dot={false}
                        name={series.label}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
                <div className="mt-2 flex flex-wrap gap-3 text-[10px]">
                  {wPrimeData.map((s) => (
                    <span key={s.key} className="flex items-center gap-1">
                      <span
                        className="inline-block h-0.5 w-5 rounded"
                        style={{ background: s.color }}
                      />
                      <span className="text-muted-foreground">{s.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* ── Recent Power Activities ── */}
            <div className="bg-card rounded-2xl border p-4">
              <SectionHeader
                title="Letzte Aktivitäten mit Leistungsdaten"
                info="Letzte 10 Aktivitäten mit Leistungsdaten. Intensity Factor (IF) = NP/FTP. TSS-Schätzung = Dauer × NP × IF / (FTP × 3600) × 100."
                className="mb-3"
              />
              {activities.isLoading ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="bg-muted h-12 animate-pulse rounded-xl"
                    />
                  ))}
                </div>
              ) : powerActivities.length > 0 ? (
                <div className="space-y-2">
                  {powerActivities.map((act) => {
                    const ftp = mFtp ?? (cp != null ? cp * 0.95 : null);
                    const np = act.normalizedPower ?? act.avgPower ?? 0;
                    const IF = ftp && ftp > 0 ? np / ftp : null;
                    const tssEst =
                      ftp && IF != null && act.durationMinutes
                        ? Math.round(
                            ((act.durationMinutes * 60 * np * IF) /
                              (ftp * 3600)) *
                              100,
                          )
                        : null;
                    const intensity =
                      IF == null
                        ? "text-muted-foreground"
                        : IF < 0.75
                          ? "text-info"
                          : IF < 0.9
                            ? "text-good"
                            : IF < 1.05
                              ? "text-caution"
                              : "text-concern";

                    return (
                      <div
                        key={act.id}
                        className="bg-secondary/40 flex items-center justify-between rounded-xl px-3 py-2.5"
                      >
                        <div>
                          <p className="text-sm font-medium capitalize">
                            {act.sportType?.replace(/_/g, " ") ?? "Aktivität"}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {act.durationMinutes != null
                              ? fmtDuration(Math.round(act.durationMinutes))
                              : "—"}
                            {tssEst != null && ` · TSS ~${tssEst}`}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className={cn("font-bold", intensity)}>
                            {Math.round(np)} W
                          </p>
                          {IF != null && (
                            <p className="text-muted-foreground text-xs">
                              IF {fmtNum(IF, 2)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-muted-foreground py-4 text-center text-sm">
                  Keine Aktivitäten mit Leistungsdaten in den letzten 90 Tagen
                  gefunden.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </PageShell>
  );
}
