"use client";

import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronsDown, ChevronsUp } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { toast } from "@acme/ui/toast";

import { IngressLink as Link } from "~/app/_components/ingress-link";
import { Glyph } from "~/components/glyph";
import { PageShell } from "~/components/page-shell";
import { SportIcon } from "~/components/sport-icon";
import {
  formatDateInTz,
  formatTimeInTz,
  useUserTimezone,
} from "~/lib/format-date";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDuration(minutes: number | null): string {
  if (minutes == null) return "—";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h} Std ${m} Min` : `${m} Min`;
}

function formatDistance(meters: number | null): string {
  if (meters == null) return "—";
  const km = meters / 1000;
  return km >= 1 ? `${fmtNum(km, 2)} km` : `${Math.round(meters)} m`;
}

function formatPace(secPerKm: number | null): string {
  if (secPerKm == null) return "—";
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${s.toString().padStart(2, "0")}/km`;
}

// Date/time formatting is timezone-aware and lives in
// ~/lib/format-date so it respects the user's profile timezone
// instead of the SSR container's UTC.

// The API humanizes raw sportType/subType slugs to English Title Case
// (see humanizeActivityRow in packages/api) before they reach this
// component, so we translate the display label here rather than
// touching the shared backend helper other agents/AI prompts rely on.
// ponytail: known sport codes only, unmapped ones fall back to the
// English title-case string — add entries here as new sports appear.
const SPORT_LABELS_DE: Record<string, string> = {
  running: "Laufen",
  "trail running": "Trailrunning",
  "treadmill running": "Laufband",
  "indoor running": "Indoor-Laufen",
  cycling: "Radfahren",
  "road biking": "Rennradfahren",
  "mountain biking": "Mountainbiken",
  "indoor cycling": "Indoor-Radfahren",
  "virtual ride": "Virtuelle Fahrt",
  "strength training": "Krafttraining",
  weightlifting: "Gewichtheben",
  swimming: "Schwimmen",
  "lap swimming": "Bahnenschwimmen",
  "open water swimming": "Freiwasserschwimmen",
  walking: "Gehen",
  "treadmill walking": "Gehen (Laufband)",
  hiking: "Wandern",
  yoga: "Yoga",
  pilates: "Pilates",
  meditation: "Meditation",
  stretching: "Dehnen",
  breathwork: "Atemübungen",
  mobility: "Beweglichkeit",
  elliptical: "Crosstrainer",
  rowing: "Rudern",
  "indoor rowing": "Indoor-Rudern",
  other: "Sonstiges",
};

function sportLabel(sportType: string | null): string {
  if (!sportType) return "Aktivität";
  const humanized = sportType
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return SPORT_LABELS_DE[humanized.toLowerCase()] ?? humanized;
}

function teColor(value: number): string {
  if (value < 2) return "text-info";
  if (value < 3) return "text-good";
  if (value < 4) return "text-caution";
  return "text-concern";
}

function teBgColor(value: number): string {
  if (value < 2) return "bg-info";
  if (value < 3) return "bg-good";
  if (value < 4) return "bg-caution";
  return "bg-concern";
}

function teLabel(value: number): string {
  if (value < 1) return "Kein";
  if (value < 2) return "Gering";
  if (value < 3) return "Erhaltend";
  if (value < 4) return "Verbessernd";
  if (value < 5) return "Stark verbessernd";
  return "Übertraining";
}

function ratingColor(rating: string): string {
  switch (rating) {
    case "elite":
      return "text-good";
    case "good":
    case "optimal":
    case "balanced":
      return "text-good";
    case "average":
    case "slight_imbalance":
    case "high":
      return "text-caution";
    case "poor":
    case "overstriding":
    case "understriding":
    case "imbalanced":
    case "low":
      return "text-concern";
    default:
      return "text-muted-foreground";
  }
}

// Running-form rating codes from the engine (ground contact time, vertical
// oscillation, stride length, cadence, GCT balance ratings) — display only,
// ratingColor()'s switch above still matches the raw English rating string.
const RATING_LABELS_DE: Record<string, string> = {
  elite: "Elite",
  good: "Gut",
  optimal: "Optimal",
  balanced: "Ausgeglichen",
  average: "Durchschnittlich",
  slight_imbalance: "Leicht unausgeglichen",
  high: "Hoch",
  poor: "Schlecht",
  overstriding: "Zu lange Schritte",
  understriding: "Zu kurze Schritte",
  imbalanced: "Unausgeglichen",
  low: "Niedrig",
};

function ratingLabel(rating: string): string {
  return (
    RATING_LABELS_DE[rating] ??
    rating.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function MetricCard({
  label,
  value,
  unit,
}: {
  label: string;
  value: string | number | null;
  unit?: string;
}) {
  return (
    <div className="bg-card rounded-xl p-3 text-center">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-lg font-bold">
        {value ?? "—"}
        {unit && value != null && (
          <span className="text-muted-foreground ml-0.5 text-xs font-normal">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

function TrainingEffectBar({
  label,
  value,
}: {
  label: string;
  value: number | null;
}) {
  if (value == null) return null;
  const pct = Math.min((value / 5) * 100, 100);
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium">{label}</span>
        <span className={cn("text-sm font-bold", teColor(value))}>
          {fmtNum(value, 1)}{" "}
          <span className="text-muted-foreground text-xs font-normal">
            {teLabel(value)}
          </span>
        </span>
      </div>
      <div className="bg-muted h-2 overflow-hidden rounded-full">
        <div
          className={cn("h-full rounded-full transition-all", teBgColor(value))}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const HR_ZONE_COLORS = [
  "var(--muted-foreground)",
  "var(--info)",
  "var(--good)",
  "var(--caution)",
  "var(--concern)",
];
const HR_ZONE_LABELS = ["Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5"];

function HrZoneChart({
  zones,
}: {
  zones: {
    zone1: number;
    zone2: number;
    zone3: number;
    zone4: number;
    zone5: number;
  };
}) {
  const data = [
    { name: "Zone 1", minutes: zones.zone1, fill: HR_ZONE_COLORS[0] },
    { name: "Zone 2", minutes: zones.zone2, fill: HR_ZONE_COLORS[1] },
    { name: "Zone 3", minutes: zones.zone3, fill: HR_ZONE_COLORS[2] },
    { name: "Zone 4", minutes: zones.zone4, fill: HR_ZONE_COLORS[3] },
    { name: "Zone 5", minutes: zones.zone5, fill: HR_ZONE_COLORS[4] },
  ];

  const total = data.reduce((s, d) => s + d.minutes, 0);
  if (total === 0) return null;

  return (
    <div className="space-y-2">
      {/* Stacked horizontal bar */}
      <div className="flex h-6 overflow-hidden rounded-full">
        {data.map(
          (d, i) =>
            d.minutes > 0 && (
              <div
                key={i}
                className="flex items-center justify-center text-[10px] font-medium text-white"
                style={{
                  width: `${(d.minutes / total) * 100}%`,
                  backgroundColor: d.fill,
                }}
              >
                {d.minutes >= 2 ? `${Math.round(d.minutes)}m` : ""}
              </div>
            ),
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {data.map((d, i) => (
          <div key={i} className="flex items-center gap-1.5 text-xs">
            <div
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: d.fill }}
            />
            <span className="text-muted-foreground">{HR_ZONE_LABELS[i]}</span>
            <span className="font-medium">{Math.round(d.minutes)}m</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RunningFormRow({
  label,
  value,
  unit,
  rating,
}: {
  label: string;
  value: number | null;
  unit: string;
  /** Omitted for plain readings that carry no benchmark of their own. */
  rating?: string;
}) {
  if (value == null || value === 0) return null;
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-muted-foreground text-sm">{label}</span>
      <div className="text-right">
        <span className="font-semibold">
          {typeof value === "number"
            ? Number.isInteger(value)
              ? value
              : fmtNum(value, 1)
            : value}
          <span className="text-muted-foreground ml-1 text-xs font-normal">
            {unit}
          </span>
        </span>
        {rating && (
          <span className={cn("ml-2 text-xs font-medium", ratingColor(rating))}>
            {ratingLabel(rating)}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Heart rate, pace and elevation over the course of one activity.
 *
 * Three stacked strips rather than one multi-axis chart: the units share no
 * scale, and on a phone a single overlaid chart is unreadable. Pace is
 * inverted so faster reads as higher, the way every running app draws it.
 */
function SampleChart({
  samples,
}: {
  samples: {
    t: number;
    hr: number | null;
    paceSecPerKm: number | null;
    altitudeM: number | null;
  }[];
}) {
  const strips = [
    { key: "hr" as const, label: "Puls", unit: "bpm", color: "var(--concern)" },
    {
      key: "paceSecPerKm" as const,
      label: "Pace",
      unit: "/km",
      color: "var(--info)",
    },
    {
      key: "altitudeM" as const,
      label: "Höhe",
      unit: "m",
      color: "var(--muted-foreground)",
    },
  ].filter((strip) => samples.some((row) => row[strip.key] != null));

  function fmtTime(seconds: number) {
    const m = Math.floor(seconds / 60);
    return m >= 60
      ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}h`
      : `${m}m`;
  }

  function fmtValue(key: string, v: number) {
    if (key !== "paceSecPerKm") return Math.round(v);
    return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`;
  }

  return (
    <div className="space-y-4">
      {strips.map((strip) => (
        <div key={strip.key}>
          <p className="text-muted-foreground mb-1 text-xs">{strip.label}</p>
          <ResponsiveContainer width="100%" height={110}>
            <AreaChart
              data={samples}
              margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
            >
              <XAxis
                dataKey="t"
                tickFormatter={fmtTime}
                tick={{ fontSize: 10 }}
                minTickGap={40}
              />
              <YAxis
                width={44}
                tick={{ fontSize: 10 }}
                domain={["dataMin", "dataMax"]}
                reversed={strip.key === "paceSecPerKm"}
                tickFormatter={(v: number) => String(fmtValue(strip.key, v))}
              />
              <Tooltip
                labelFormatter={(v) =>
                  typeof v === "number" ? fmtTime(v) : ""
                }
                formatter={(v) =>
                  typeof v === "number"
                    ? [`${fmtValue(strip.key, v)} ${strip.unit}`, strip.label]
                    : ["—", strip.label]
                }
              />
              <Area
                type="monotone"
                dataKey={strip.key}
                stroke={strip.color}
                fill={strip.color}
                fillOpacity={0.15}
                strokeWidth={1.5}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ))}
    </div>
  );
}

function LapTable({
  laps,
}: {
  laps: {
    index: number;
    distanceMeters: number;
    durationSeconds: number;
    avgHr?: number;
    avgPace?: number;
    avgPower?: number;
  }[];
}) {
  const hasHr = laps.some((l) => l.avgHr);
  const hasPower = laps.some((l) => l.avgPower);

  // Fastest / slowest by pace
  const paces = laps
    .filter((l) => l.distanceMeters > 0)
    .map((l) => ({
      idx: l.index,
      pace: (l.durationSeconds / l.distanceMeters) * 1000,
    }));
  const fastestIdx = paces.length
    ? paces.reduce((a, b) => (a.pace < b.pace ? a : b)).idx
    : -1;
  const slowestIdx = paces.length
    ? paces.reduce((a, b) => (a.pace > b.pace ? a : b)).idx
    : -1;

  function hrZoneColor(hr: number | undefined): string {
    if (!hr) return "";
    if (hr < 115) return "text-info";
    if (hr < 138) return "text-good";
    if (hr < 155) return "text-caution";
    if (hr < 170) return "text-elevated";
    return "text-concern";
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            <th className="pr-3 pb-2">Lap</th>
            <th className="pr-3 pb-2">Distanz</th>
            <th className="pr-3 pb-2">Zeit</th>
            <th className="pr-3 pb-2">Pace</th>
            {hasHr && <th className="pr-3 pb-2">Puls</th>}
            {hasPower && <th className="pr-3 pb-2">Power</th>}
          </tr>
        </thead>
        <tbody>
          {laps.map((lap) => {
            const m = Math.floor(lap.durationSeconds / 60);
            const s = Math.round(lap.durationSeconds % 60);
            const paceSecPerKm =
              lap.distanceMeters > 0
                ? (lap.durationSeconds / lap.distanceMeters) * 1000
                : null;
            const isFastest = lap.index === fastestIdx;
            const isSlowest =
              lap.index === slowestIdx && fastestIdx !== slowestIdx;
            return (
              <tr
                key={lap.index}
                className={cn(
                  "border-border border-b",
                  isFastest ? "bg-good/10" : isSlowest ? "bg-concern/10" : "",
                )}
              >
                <td className="py-1.5 pr-3 font-medium">
                  {lap.index}
                  {isFastest && (
                    <ChevronsUp
                      className="text-good ml-1 inline size-3.5"
                      aria-label="schneller"
                    />
                  )}
                  {isSlowest && (
                    <ChevronsDown
                      className="text-concern ml-1 inline size-3.5"
                      aria-label="langsamer"
                    />
                  )}
                </td>
                <td className="py-1.5 pr-3">
                  {formatDistance(lap.distanceMeters)}
                </td>
                <td className="py-1.5 pr-3">
                  {m}:{s.toString().padStart(2, "0")}
                </td>
                <td className="py-1.5 pr-3">{formatPace(paceSecPerKm)}</td>
                {hasHr && (
                  <td className={cn("py-1.5 pr-3", hrZoneColor(lap.avgHr))}>
                    {lap.avgHr ?? "—"}
                  </td>
                )}
                {hasPower && (
                  <td className="py-1.5 pr-3">
                    {lap.avgPower != null
                      ? `${Math.round(lap.avgPower)}W`
                      : "—"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function ActivityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const queryClient = useQueryClient();

  const { data: activity, isLoading } = useQuery(
    trpc.activity.getDetail.queryOptions({ id }),
  );

  // -- Session Report state --
  const [rpe, setRpe] = useState<number | null>(null);
  const [sessionType, setSessionType] = useState<string | null>(null);
  const [drillNotes, setDrillNotes] = useState("");
  const [reportSynced, setReportSynced] = useState(false);

  const reportQuery = useQuery(
    trpc.sessionReport.getByActivity.queryOptions({ activityId: id }),
  );

  // Populate from existing report
  if (reportQuery.data && !reportSynced) {
    const r = reportQuery.data;
    setRpe(r.rpe);
    setSessionType(r.sessionType ?? null);
    setDrillNotes(r.drillNotes ?? "");
    setReportSynced(true);
  }

  const upsertReportMutation = useMutation(
    trpc.sessionReport.upsert.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(trpc.sessionReport.pathFilter());
        toast.success("Sitzungsbericht gespeichert");
      },
      onError: (err) => toast.error(err.message),
    }),
  );

  if (isLoading) {
    return (
      <PageShell density="data">
        <div className="space-y-4">
          <div className="bg-muted h-6 w-32 animate-pulse rounded" />
          <div className="bg-card h-32 animate-pulse rounded-xl" />
          <div className="grid-metrics">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-card h-20 animate-pulse rounded-xl" />
            ))}
          </div>
        </div>
      </PageShell>
    );
  }

  if (!activity) {
    return (
      <PageShell density="data">
        <div className="space-y-4">
          <Link
            href="/activities"
            className="text-primary inline-flex items-center gap-1 text-sm"
          >
            Zurück zu Aktivitäten
          </Link>
          <div className="bg-card rounded-xl p-8 text-center">
            <p className="text-lg font-medium">Aktivität nicht gefunden</p>
            <p className="text-muted-foreground mt-1 text-sm">
              Diese Aktivität wurde möglicherweise gelöscht oder existiert
              nicht.
            </p>
          </div>
        </div>
      </PageShell>
    );
  }

  const isRunning = activity.sportType?.toLowerCase().includes("run");
  const hasPower =
    activity.avgPower != null || activity.normalizedPower != null;

  // Prefer the pre-parsed laps column; fall back to rawGarminData.laps
  const laps: {
    index: number;
    distanceMeters: number;
    durationSeconds: number;
    avgHr?: number;
    avgPace?: number;
    avgPower?: number;
  }[] = (() => {
    if (activity.laps != null && activity.laps.length > 0) {
      return activity.laps;
    }

    // Try extracting from rawGarminData
    const raw = activity.rawGarminData as
      | { laps?: Record<string, unknown>[] }
      | null
      | undefined;
    if (!raw?.laps || !Array.isArray(raw.laps) || raw.laps.length === 0) {
      return [];
    }

    return raw.laps.map((lap, i) => ({
      index: i + 1,
      distanceMeters: Number(lap.distanceInMeters ?? 0),
      durationSeconds: Number(lap.durationInSeconds ?? 0),
      avgHr:
        lap.averageHeartRateInBeatsPerMinute != null
          ? Number(lap.averageHeartRateInBeatsPerMinute)
          : undefined,
      avgPace:
        lap.averagePaceInMinutesPerKilometer != null
          ? Number(lap.averagePaceInMinutesPerKilometer) * 60
          : undefined,
      avgPower:
        lap.averagePowerInWatts != null
          ? Number(lap.averagePowerInWatts)
          : undefined,
    }));
  })();
  const hasLaps = laps.length > 0;

  return (
    <PageShell density="data">
      <div className="space-y-5">
        {/* Back link */}
        <Link
          href="/activities"
          className="text-primary inline-flex items-center gap-1 text-sm"
        >
          Zurück zu Aktivitäten
        </Link>

        {/* Header */}
        <div className="bg-card rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-xl">
              <SportIcon type={activity.sportType} />
            </div>
            <div>
              <h1 className="page-title">{sportLabel(activity.sportType)}</h1>
              <p className="text-muted-foreground text-sm">
                {formatDateInTz(activity.startedAt, timezone, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}{" "}
                · {formatTimeInTz(activity.startedAt, timezone)}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span>
              <span className="text-muted-foreground">Dauer:</span>{" "}
              <span className="font-semibold">
                {formatDuration(activity.durationMinutes)}
              </span>
            </span>
            {activity.distanceMeters != null && activity.distanceMeters > 0 && (
              <span>
                <span className="text-muted-foreground">Distanz:</span>{" "}
                <span className="font-semibold">
                  {formatDistance(activity.distanceMeters)}
                </span>
              </span>
            )}
            {activity.avgPaceSecPerKm != null && (
              <span>
                <span className="text-muted-foreground">Pace:</span>{" "}
                <span className="font-semibold">
                  {formatPace(activity.avgPaceSecPerKm)}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Key Metrics */}
        <div className="grid-metrics">
          <MetricCard label="Ø Puls" value={activity.avgHr} unit="bpm" />
          <MetricCard label="Maximalpuls" value={activity.maxHr} unit="bpm" />
          <MetricCard label="Kalorien" value={activity.calories} unit="kcal" />
          <MetricCard
            label="Strain"
            value={
              activity.strainScore != null
                ? Math.round(activity.strainScore)
                : null
            }
          />
        </div>

        {/* Numeric detail panels — grid-panels so they don't stack in one
          narrow column on wide viewports. */}
        <div className="grid-panels">
          {/* Training Effects */}
          {(activity.aerobicTE != null || activity.anaerobicTE != null) && (
            <section className="bg-card space-y-3 rounded-xl p-4">
              <h2 className="text-sm font-medium">Trainingseffekt</h2>
              <TrainingEffectBar label="Aerob" value={activity.aerobicTE} />
              <TrainingEffectBar label="Anaerob" value={activity.anaerobicTE} />
            </section>
          )}

          {/* HR Zones */}
          {activity.hrZoneMinutes != null && (
            <section className="bg-card space-y-3 rounded-xl p-4">
              <h2 className="text-sm font-medium">HF-Zonen</h2>
              <HrZoneChart
                zones={
                  activity.hrZoneMinutes as {
                    zone1: number;
                    zone2: number;
                    zone3: number;
                    zone4: number;
                    zone5: number;
                  }
                }
              />
            </section>
          )}

          {/* Running Form */}
          {isRunning && activity.runningFormScore != null && (
            <section className="bg-card space-y-2 rounded-xl p-4">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-medium">Laufdynamik</h2>
                <div className="flex items-baseline gap-1">
                  <span className="text-2xl font-bold">
                    {activity.runningFormScore.overall}
                  </span>
                  <span className="text-muted-foreground text-xs">/100</span>
                </div>
              </div>

              <div className="divide-border divide-y">
                <RunningFormRow
                  label="Bodenkontaktzeit"
                  value={activity.runningFormScore.groundContactTime.value}
                  unit="ms"
                  rating={activity.runningFormScore.groundContactTime.rating}
                />
                <RunningFormRow
                  label="Vertikale Bewegung"
                  value={activity.runningFormScore.verticalOscillation.value}
                  unit="cm"
                  rating={activity.runningFormScore.verticalOscillation.rating}
                />
                <RunningFormRow
                  label="Schrittlänge"
                  value={activity.runningFormScore.strideLength.value}
                  unit="m"
                  rating={activity.runningFormScore.strideLength.rating}
                />
                <RunningFormRow
                  label="Vertikales Verhältnis"
                  value={activity.runningFormScore.verticalRatio.value}
                  unit="%"
                  rating={activity.runningFormScore.verticalRatio.rating}
                />
                <RunningFormRow
                  label="Max. Kadenz"
                  value={activity.maxCadence ?? null}
                  unit="spm"
                />
                <RunningFormRow
                  label="Atemfrequenz"
                  value={activity.avgRespirationRate ?? null}
                  unit="/min"
                />
                <RunningFormRow
                  label="Kadenz"
                  value={activity.runningFormScore.cadence.value}
                  unit="spm"
                  rating={activity.runningFormScore.cadence.rating}
                />
                <RunningFormRow
                  label="Bodenkontaktzeit-Balance"
                  value={activity.runningFormScore.gctBalance.value}
                  unit="%"
                  rating={activity.runningFormScore.gctBalance.rating}
                />
              </div>
            </section>
          )}

          {/* Elevation */}
          {(activity.elevationGain != null ||
            activity.elevationLoss != null) && (
            <section className="bg-card space-y-3 rounded-xl p-4">
              <h2 className="text-sm font-medium">Höhenmeter</h2>
              <div className="flex gap-6 text-sm">
                {activity.elevationGain != null && (
                  <span>
                    <span className="text-good">↑</span>{" "}
                    <span className="font-semibold">
                      {Math.round(activity.elevationGain)}
                    </span>
                    <span className="text-muted-foreground ml-0.5 text-xs">
                      m
                    </span>
                  </span>
                )}
                {activity.elevationLoss != null && (
                  <span>
                    <span className="text-concern">↓</span>{" "}
                    <span className="font-semibold">
                      {Math.round(activity.elevationLoss)}
                    </span>
                    <span className="text-muted-foreground ml-0.5 text-xs">
                      m
                    </span>
                  </span>
                )}
              </div>
            </section>
          )}

          {/* Pace / Power Stats */}
          {(isRunning || hasPower) && (
            <section className="bg-card space-y-3 rounded-xl p-4">
              <h2 className="text-sm font-medium">
                {hasPower ? "Power & Pace" : "Pace"}
              </h2>
              <div className="grid-metrics">
                {activity.avgPaceSecPerKm != null && (
                  <div>
                    <p className="text-muted-foreground text-xs">Ø Pace</p>
                    <p className="font-semibold">
                      {formatPace(activity.avgPaceSecPerKm)}
                    </p>
                  </div>
                )}
                {activity.avgCadence != null && (
                  <div>
                    <p className="text-muted-foreground text-xs">Ø Kadenz</p>
                    <p className="font-semibold">
                      {Math.round(activity.avgCadence)} spm
                    </p>
                  </div>
                )}
                {activity.avgPower != null && (
                  <div>
                    <p className="text-muted-foreground text-xs">Ø Power</p>
                    <p className="font-semibold">
                      {Math.round(activity.avgPower)} W
                    </p>
                  </div>
                )}
                {activity.normalizedPower != null && (
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Normalisierte Power
                    </p>
                    <p className="font-semibold">
                      {Math.round(activity.normalizedPower)} W
                    </p>
                  </div>
                )}
                {activity.maxPower != null && (
                  <div>
                    <p className="text-muted-foreground text-xs">Max. Power</p>
                    <p className="font-semibold">
                      {Math.round(activity.maxPower)} W
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Weather — from Garmin's per-activity weather endpoint */}
        {activity.weather && (
          <section className="bg-card space-y-3 rounded-xl p-4">
            <h2 className="text-sm font-medium">Wetter</h2>
            <div className="grid-metrics">
              {activity.weather.tempC != null && (
                <div>
                  <p className="text-muted-foreground text-xs">Temperatur</p>
                  <p className="font-semibold">{activity.weather.tempC} °C</p>
                </div>
              )}
              {activity.weather.feelsLikeC != null && (
                <div>
                  <p className="text-muted-foreground text-xs">Gefühlt</p>
                  <p className="font-semibold">
                    {activity.weather.feelsLikeC} °C
                  </p>
                </div>
              )}
              {activity.weather.humidityPct != null && (
                <div>
                  <p className="text-muted-foreground text-xs">Luftfeuchte</p>
                  <p className="font-semibold">
                    {Math.round(activity.weather.humidityPct)} %
                  </p>
                </div>
              )}
              {activity.weather.windKph != null && (
                <div>
                  <p className="text-muted-foreground text-xs">Wind</p>
                  <p className="font-semibold">
                    {activity.weather.windKph} km/h
                  </p>
                </div>
              )}
            </div>
            {activity.weather.description && (
              <p className="text-muted-foreground text-xs">
                {activity.weather.description}
              </p>
            )}
          </section>
        )}

        {/* Sample stream — per-second heart rate, pace and elevation */}
        {activity.samples && activity.samples.length > 1 && (
          <section className="bg-card space-y-3 rounded-xl p-4">
            <h2 className="text-sm font-medium">Verlauf</h2>
            <SampleChart samples={activity.samples} />
          </section>
        )}

        {/* Laps */}
        {hasLaps ? (
          <section className="bg-card space-y-3 rounded-xl p-4">
            <h2 className="text-sm font-medium">Laps</h2>
            <LapTable laps={laps} />
          </section>
        ) : (
          <section className="bg-card rounded-xl p-4 text-center">
            <p className="text-muted-foreground text-sm">
              Keine Lap-Daten für diese Aktivität verfügbar.
            </p>
          </section>
        )}

        {/* VO2max / EPOC */}
        {(activity.vo2maxEstimate != null || activity.epocMl != null) && (
          <div className="grid-metrics">
            {activity.vo2maxEstimate != null && (
              <MetricCard
                label="VO₂ Max"
                value={fmtNum(activity.vo2maxEstimate, 1)}
                unit="ml/kg/min"
              />
            )}
            {activity.epocMl != null && (
              <MetricCard
                label="EPOC"
                value={Math.round(activity.epocMl)}
                unit="mL"
              />
            )}
          </div>
        )}

        <div className="grid-panels">
          {/* ── Efficiency Analysis ── */}
          {(isRunning || hasPower) && activity.avgHr != null && (
            <section className="bg-card space-y-3 rounded-xl p-4">
              <h2 className="text-sm font-medium">Effizienzanalyse</h2>
              {isRunning &&
                activity.avgPaceSecPerKm != null &&
                activity.avgHr != null && (
                  <div className="space-y-1">
                    <p className="text-muted-foreground text-xs">
                      Aerobe Effizienz (AeT)
                    </p>
                    <p className="text-lg font-bold">
                      {fmtNum(
                        ((100 / activity.avgPaceSecPerKm) * 100) /
                          activity.avgHr,
                        2,
                      )}
                      <span className="text-muted-foreground ml-1 text-xs font-normal">
                        (Pace-Einheiten / Puls · höher = besser)
                      </span>
                    </p>
                  </div>
                )}
              {hasPower &&
                activity.avgPower != null &&
                activity.avgHr != null && (
                  <div className="space-y-1">
                    <p className="text-muted-foreground text-xs">
                      Power:Puls-Verhältnis
                    </p>
                    <p className="text-lg font-bold">
                      {fmtNum(activity.avgPower / activity.avgHr, 2)}
                      <span className="text-muted-foreground ml-1 text-xs font-normal">
                        W/bpm
                      </span>
                    </p>
                  </div>
                )}
              {/* GAP — Grade Adjusted Pace */}
              {isRunning &&
                activity.avgPaceSecPerKm != null &&
                activity.elevationGain != null &&
                activity.distanceMeters != null &&
                activity.distanceMeters > 0 && (
                  <div className="space-y-1">
                    <p className="text-muted-foreground text-xs">
                      Höhenbereinigte Pace (GAP)
                    </p>
                    {(() => {
                      const gap =
                        activity.avgPaceSecPerKm *
                        (1 +
                          (activity.elevationGain / activity.distanceMeters) *
                            0.033);
                      const m = Math.floor(gap / 60);
                      const s = Math.round(gap % 60);
                      return (
                        <p className="text-lg font-bold">
                          {m}:{s.toString().padStart(2, "0")}/km
                          <span className="text-muted-foreground ml-1 text-xs font-normal">
                            GAP
                          </span>
                        </p>
                      );
                    })()}
                  </div>
                )}
            </section>
          )}

          {/* ── HR Zone Mini-Chart ── */}
          {activity.hrZoneMinutes != null &&
            (() => {
              const z = activity.hrZoneMinutes as {
                zone1?: number;
                zone2?: number;
                zone3?: number;
                zone4?: number;
                zone5?: number;
              };
              const zones = [
                { key: "Z1", val: z.zone1 ?? 0, color: "var(--info)" },
                { key: "Z2", val: z.zone2 ?? 0, color: "var(--good)" },
                { key: "Z3", val: z.zone3 ?? 0, color: "var(--caution)" },
                { key: "Z4", val: z.zone4 ?? 0, color: "var(--elevated)" },
                { key: "Z5", val: z.zone5 ?? 0, color: "var(--concern)" },
              ];
              const total = zones.reduce((s, z) => s + z.val, 0);
              if (total === 0) return null;
              return (
                <section className="bg-card space-y-3 rounded-xl p-4">
                  <h2 className="text-sm font-medium">Zonenverteilung</h2>
                  <div className="flex h-4 w-full overflow-hidden rounded-full">
                    {zones.map((z) =>
                      z.val > 0 ? (
                        <div
                          key={z.key}
                          style={{
                            width: `${(z.val / total) * 100}%`,
                            backgroundColor: z.color,
                          }}
                          title={`${z.key}: ${z.val} min`}
                        />
                      ) : null,
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {zones.map((z) => (
                      <span key={z.key} className="flex items-center gap-1">
                        <span
                          className="h-2 w-2 rounded-sm"
                          style={{ backgroundColor: z.color }}
                        />
                        <span className="text-muted-foreground">
                          {z.key}: {z.val}m (
                          {total > 0 ? Math.round((z.val / total) * 100) : 0}%)
                        </span>
                      </span>
                    ))}
                  </div>
                </section>
              );
            })()}
        </div>

        {/* Post-Session Report */}
        <section className="bg-card space-y-4 rounded-2xl border p-4">
          <h2 className="text-sm font-medium">Trainings-RPE</h2>

          {/* RPE buttons 1-10 */}
          <div className="space-y-2">
            <p className="text-muted-foreground text-xs">
              Bewerte deine wahrgenommene Anstrengung (1 = sehr leicht · 10 =
              maximale Anstrengung)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                <button
                  key={n}
                  onClick={() => setRpe(rpe === n ? null : n)}
                  className={cn(
                    "h-9 w-9 rounded-xl border text-sm font-bold transition-all",
                    rpe === n
                      ? n <= 3
                        ? "border-info/50 bg-info/30 text-info"
                        : n <= 6
                          ? "border-good/50 bg-good/30 text-good"
                          : n <= 8
                            ? "border-caution/50 bg-caution/30 text-caution"
                            : "border-concern/50 bg-concern/30 text-concern"
                      : n <= 3
                        ? "border-info/20 text-info/60 hover:bg-info/10"
                        : n <= 6
                          ? "border-good/20 text-good/60 hover:bg-good/10"
                          : n <= 8
                            ? "border-caution/20 text-caution/60 hover:bg-caution/10"
                            : "border-concern/20 text-concern/60 hover:bg-concern/10",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Session Type */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Trainingsart</p>
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: "base", emoji: "🏃", label: "Grundlage" },
                { key: "threshold", emoji: "⚡", label: "Threshold" },
                { key: "interval", emoji: "🔥", label: "Intervall" },
                { key: "recovery", emoji: "😴", label: "Erholung" },
                { key: "race", emoji: "🏁", label: "Wettkampf" },
                { key: "strength", emoji: "💪", label: "Kraft" },
                { key: "mobility", emoji: "🧘", label: "Beweglichkeit" },
              ].map((st) => (
                <button
                  key={st.key}
                  onClick={() =>
                    setSessionType(sessionType === st.key ? null : st.key)
                  }
                  className={cn(
                    "flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs transition-all",
                    sessionType === st.key
                      ? "border-primary/50 bg-primary/20 text-primary"
                      : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                  )}
                >
                  <span>
                    <Glyph emoji={st.emoji} />
                  </span>
                  <span className="font-medium">{st.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Drill Notes */}
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Übungsnotizen</p>
            <textarea
              rows={2}
              placeholder="z. B. Steigerungen, Übungen, Schlüsselintervalle …"
              value={drillNotes}
              onChange={(e) => setDrillNotes(e.target.value)}
              className="bg-secondary/50 border-border focus:ring-primary/40 w-full rounded-xl border p-2.5 text-xs focus:ring-2 focus:outline-none"
            />
          </div>

          <Button
            className="w-full"
            disabled={rpe === null || upsertReportMutation.isPending}
            onClick={() => {
              if (rpe === null) return;
              upsertReportMutation.mutate({
                activityId: id,
                garminActivityId: activity.garminActivityId ?? undefined,
                durationMinutes: activity.durationMinutes ?? undefined,
                rpe,
                sessionType:
                  (sessionType as
                    | "base"
                    | "threshold"
                    | "interval"
                    | "recovery"
                    | "race"
                    | "strength"
                    | "mobility"
                    | undefined) ?? undefined,
                drillNotes: drillNotes || undefined,
              });
            }}
          >
            {upsertReportMutation.isPending
              ? "Wird gespeichert…"
              : "Bericht speichern"}
          </Button>
        </section>
      </div>
    </PageShell>
  );
}
