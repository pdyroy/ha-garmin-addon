"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, X } from "lucide-react";

import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { toast } from "@acme/ui/toast";

import { IngressLink as Link } from "~/app/_components/ingress-link";
import { Glyph } from "~/components/glyph";
import { PageShell } from "~/components/page-shell";
import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import { fmtNum } from "~/lib/format-number";
import { useTRPC } from "~/trpc/react";

// ---------------------------------------------------------------------------
// Tag definitions (legacy lifestyle tags)
// ---------------------------------------------------------------------------

interface TagDef {
  key: string;
  emoji: string;
  label: string;
  type: "toggle" | "select";
  options?: string[];
}

// tag.options values are stored verbatim in the tags object sent to the
// API (see handleSave) and rendered back as-is in the active-tag badge —
// they're data, not just display text, so they stay in English. Only
// `label` (shown on the button itself) is translated.
const TAGS: TagDef[] = [
  { key: "alcohol", emoji: "🍺", label: "Alkohol", type: "toggle" },
  {
    key: "caffeine",
    emoji: "☕",
    label: "Koffein",
    type: "select",
    options: ["1", "2", "3+"],
  },
  { key: "travel", emoji: "✈️", label: "Reise", type: "toggle" },
  {
    key: "stress",
    emoji: "😰",
    label: "Stress",
    type: "select",
    options: ["low", "med", "high"],
  },
  {
    key: "hydration",
    emoji: "💧",
    label: "Hydration",
    type: "select",
    options: ["poor", "ok", "good", "excellent"],
  },
  { key: "meditation", emoji: "🧘", label: "Meditation", type: "toggle" },
  { key: "illness", emoji: "🤒", label: "Krankheit", type: "toggle" },
  { key: "social", emoji: "🎉", label: "Soziales", type: "toggle" },
  {
    key: "supplements",
    emoji: "💊",
    label: "Nahrungsergänzung",
    type: "toggle",
  },
];

const TAG_COLORS: Record<string, string> = {
  alcohol: "bg-caution/20 text-caution border-caution/30",
  caffeine: "bg-caution/20 text-caution border-caution/30",
  travel: "bg-info/20 text-info border-info/30",
  stress: "bg-concern/20 text-concern border-concern/30",
  hydration: "bg-chart-3/20 text-chart-3 border-chart-3/30",
  meditation: "bg-chart-4/20 text-chart-4 border-chart-4/30",
  illness: "bg-elevated/20 text-elevated border-elevated/30",
  social: "bg-primary/20 text-primary border-primary/30",
  supplements: "bg-good/20 text-good border-good/30",
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Rendered directly as button text AND stored/sent to the API as
// sorenessRegions data (see handleSave) — left in English rather than
// splitting display from stored value here.
const SORENESS_REGIONS = [
  "quads",
  "hamstrings",
  "calves",
  "glutes",
  "hip flexors",
  "lower back",
  "upper back",
  "shoulders",
  "arms",
  "chest",
  "neck",
];

const MENSTRUAL_PHASES = [
  { key: "follicular", label: "Follikelphase", emoji: "🌱" },
  { key: "ovulation", label: "Eisprung", emoji: "🌕" },
  { key: "luteal", label: "Lutealphase", emoji: "🍂" },
  { key: "menstrual", label: "Menstruation", emoji: "🔴" },
] as const;

type MenstrualPhase = "follicular" | "ovulation" | "luteal" | "menstrual";

const CAFFEINE_OPTIONS = [0, 100, 200, 300, 400];
const ALCOHOL_OPTIONS = [0, 1, 2, 3, 4, 5];
const NAP_OPTIONS = [0, 15, 20, 30, 45, 60, 90];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toDateStr(d: Date, timezone?: string): string {
  if (!timezone) return d.toISOString().slice(0, 10);
  // Use Intl with en-CA (YYYY-MM-DD locale) to get the calendar day in the
  // user's timezone — avoids a UTC-vs-local-day off-by-one at day boundaries.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

// c.strength from trpc.analytics.getCorrelations — "strong" | "moderate" |
// "weak" | "none" (packages/engine/src/types.ts). Display only: the raw
// value still drives the badge color className below.
const STRENGTH_LABELS_DE: Record<string, string> = {
  strong: "Stark",
  moderate: "Mäßig",
  weak: "Schwach",
  none: "Keine",
};

function strengthLabel(strength: string): string {
  return STRENGTH_LABELS_DE[strength] ?? strength;
}

function fmtDate(iso: string, timezone: string): string {
  return formatDateInTz(iso, timezone, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function dateRange(days: number): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - days);
  return { startDate: toDateStr(start), endDate: toDateStr(end) };
}

function ScoreSlider({
  value,
  onChange,
  min = 1,
  max = 10,
  lowLabel,
  midLabel,
  highLabel,
}: {
  value: number | null;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  lowLabel: string;
  midLabel: string;
  highLabel: string;
}) {
  return (
    <div className="space-y-2">
      <input
        type="range"
        min={min}
        max={max}
        value={value ?? min}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary w-full"
      />
      <div className="text-muted-foreground flex justify-between text-[10px]">
        <span>{lowLabel}</span>
        <span className="text-foreground font-bold">{value ?? "—"}</span>
        <span>{highLabel}</span>
      </div>
      <p className="text-muted-foreground text-center text-xs">{midLabel}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function JournalPage() {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const queryClient = useQueryClient();

  // -- Date selection --
  const [selectedDate, setSelectedDate] = useState(
    toDateStr(new Date(), timezone),
  );
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState<Record<string, boolean | number | string>>(
    {},
  );
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  // -- Body Feel --
  const [sorenessScore, setSorenessScore] = useState<number | null>(null);
  const [sorenessRegions, setSorenessRegions] = useState<string[]>([]);
  const [moodScore, setMoodScore] = useState<number | null>(null);

  // -- Inputs --
  const [caffeineAmountMg, setCaffeineAmountMg] = useState<number | null>(null);
  const [caffeineTime, setCaffeineTime] = useState("");
  const [alcoholDrinks, setAlcoholDrinks] = useState<number | null>(null);
  const [napMinutes, setNapMinutes] = useState<number | null>(null);
  const [medicationsText, setMedicationsText] = useState("");

  // -- Cycle --
  const [showCycle, setShowCycle] = useState(false);
  const [menstrualPhase, setMenstrualPhase] = useState<MenstrualPhase | null>(
    null,
  );

  // -- Queries --
  const range = useMemo(() => dateRange(14), []);

  const entryQuery = useQuery(
    trpc.journal.getByDate.queryOptions({ date: selectedDate }),
  );

  const historyQuery = useQuery(trpc.journal.list.queryOptions(range));

  const correlationsQuery = useQuery(
    trpc.analytics.getCorrelations.queryOptions({ period: "30d" }),
  );

  const profileQuery = useQuery(trpc.profile.get.queryOptions());
  // Hide cycle tracking UI for male profiles. Female / other / unspecified
  // users keep the (collapsed-by-default) section visible. Wait until the
  // profile query has resolved so the section doesn't briefly render for
  // male profiles on initial mount (and so a quick save before profile
  // arrives can't accidentally persist menstrualPhase data).
  const showCycleTracking =
    profileQuery.isSuccess && profileQuery.data?.sex !== "male";

  // Sync form when entry data changes
  const loadedDate = entryQuery.data?.date;
  const [syncedDate, setSyncedDate] = useState<string | null>(null);
  if (loadedDate && loadedDate !== syncedDate) {
    const entry = entryQuery.data;
    setTags(entry?.tags! ?? {});
    setNotes(entry?.notes! ?? "");
    setSorenessScore(entry?.sorenessScore! ?? null);
    setSorenessRegions(entry?.sorenessRegions! ?? []);
    setMoodScore(entry?.moodScore! ?? null);
    setCaffeineAmountMg(entry?.caffeineAmountMg! ?? null);
    setCaffeineTime(entry?.caffeineTime! ?? "");
    setAlcoholDrinks(entry?.alcoholDrinks! ?? null);
    setNapMinutes(entry?.napMinutes! ?? null);
    setMedicationsText((entry?.medications! ?? []).join(", "));
    const phase = entry?.menstrualPhase as MenstrualPhase | undefined;
    setMenstrualPhase(phase ?? null);
    if (phase) setShowCycle(true);
    setSyncedDate(loadedDate);
  }
  if (
    !entryQuery.isLoading &&
    !entryQuery.data &&
    syncedDate !== selectedDate
  ) {
    if (syncedDate !== null || Object.keys(tags).length > 0 || notes !== "") {
      setTags({});
      setNotes("");
      setSorenessScore(null);
      setSorenessRegions([]);
      setMoodScore(null);
      setCaffeineAmountMg(null);
      setCaffeineTime("");
      setAlcoholDrinks(null);
      setNapMinutes(null);
      setMedicationsText("");
      setMenstrualPhase(null);
      setSyncedDate(selectedDate);
    }
  }

  // -- Mutations --
  const upsertMutation = useMutation(
    trpc.journal.upsert.mutationOptions({
      onSuccess: () => {
        toast.success("Eintrag gespeichert");
        void queryClient.invalidateQueries(trpc.journal.pathFilter());
      },
      onError: (err) => {
        toast.error(err.message);
      },
    }),
  );

  const deleteMutation = useMutation(
    trpc.journal.delete.mutationOptions({
      onSuccess: () => {
        toast.success("Eintrag gelöscht");
        setDeleteConfirm(null);
        void queryClient.invalidateQueries(trpc.journal.pathFilter());
      },
      onError: (err) => {
        toast.error(err.message);
      },
    }),
  );

  // -- Tag handlers --
  function toggleTag(key: string) {
    setTags((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = true;
      }
      return next;
    });
  }

  function cycleSelectTag(key: string, options: string[]) {
    setTags((prev) => {
      const next = { ...prev };
      const current = next[key] as string | undefined;
      if (!current) {
        next[key] = options[0]!;
      } else {
        const idx = options.indexOf(current);
        if (idx === options.length - 1) {
          delete next[key];
        } else {
          next[key] = options[idx + 1]!;
        }
      }
      return next;
    });
  }

  function toggleSorenessRegion(region: string) {
    setSorenessRegions((prev) =>
      prev.includes(region)
        ? prev.filter((r) => r !== region)
        : [...prev, region],
    );
  }

  function handleSave() {
    const medications = medicationsText
      ? medicationsText
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      : [];

    upsertMutation.mutate({
      date: selectedDate,
      tags,
      notes: notes || undefined,
      sorenessScore: sorenessScore ?? undefined,
      sorenessRegions: sorenessRegions.length ? sorenessRegions : undefined,
      moodScore: moodScore ?? undefined,
      caffeineAmountMg: caffeineAmountMg ?? undefined,
      caffeineTime: caffeineTime || undefined,
      alcoholDrinks: alcoholDrinks ?? undefined,
      napMinutes: napMinutes ?? undefined,
      medications: medications.length ? medications : undefined,
      menstrualPhase: showCycleTracking
        ? (menstrualPhase ?? undefined)
        : undefined,
    });
  }

  function loadEntry(date: string) {
    setSyncedDate(null);
    setSelectedDate(date);
  }

  function shiftDate(dir: -1 | 1) {
    const d = new Date(selectedDate + "T12:00:00");
    d.setDate(d.getDate() + dir);
    const next = toDateStr(d);
    if (next > toDateStr(new Date(), timezone)) return;
    setSyncedDate(null);
    setSelectedDate(next);
  }

  const topCorrelations = (correlationsQuery.data ?? []).slice(0, 3);

  return (
    <PageShell density="reading">
      {/* ---- Header ---- */}
      <div className="mb-6">
        <h1 className="page-title">Journal</h1>
        <p className="text-muted-foreground text-sm">
          Erfasse Faktoren, die deine Leistung beeinflussen
        </p>
      </div>

      <div className="space-y-6">
        {/* ---- Date Selector ---- */}
        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" onClick={() => shiftDate(-1)}>
            ←
          </Button>
          <button
            className="text-sm font-medium"
            onClick={() => {
              setSyncedDate(null);
              setSelectedDate(toDateStr(new Date(), timezone));
            }}
          >
            {selectedDate === toDateStr(new Date(), timezone)
              ? "Heute"
              : fmtDate(selectedDate, timezone)}
          </button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => shiftDate(1)}
            disabled={selectedDate === toDateStr(new Date(), timezone)}
          >
            →
          </Button>
        </div>

        {/* ---- Body Feel Section ---- */}
        <div className="bg-card space-y-5 rounded-2xl border p-4">
          <h2 className="text-sm font-medium">Körpergefühl</h2>

          {/* Soreness Score */}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Muskelkater{" "}
              <span className="text-muted-foreground text-xs font-normal">
                (1 = Keiner · 10 = Stark)
              </span>
            </p>
            <ScoreSlider
              value={sorenessScore}
              onChange={setSorenessScore}
              lowLabel="Keiner"
              midLabel="Wie stark ist dein Muskelkater?"
              highLabel="Stark"
            />
          </div>

          {/* Soreness Regions */}
          {sorenessScore !== null && sorenessScore > 1 && (
            <div className="space-y-2">
              <p className="text-muted-foreground text-xs font-medium">Wo?</p>
              <div className="flex flex-wrap gap-1.5">
                {SORENESS_REGIONS.map((region) => (
                  <button
                    key={region}
                    onClick={() => toggleSorenessRegion(region)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs transition-all",
                      sorenessRegions.includes(region)
                        ? "border-elevated/50 bg-elevated/20 text-elevated"
                        : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                    )}
                  >
                    {region}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mood Score */}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Stimmung{" "}
              <span className="text-muted-foreground text-xs font-normal">
                (1 = Schlecht · 10 = Großartig)
              </span>
            </p>
            <ScoreSlider
              value={moodScore}
              onChange={setMoodScore}
              lowLabel="Schlecht"
              midLabel="Wie fühlst du dich?"
              highLabel="Großartig"
            />
          </div>
        </div>

        {/* ---- Inputs Section ---- */}
        <div className="bg-card space-y-5 rounded-2xl border p-4">
          <h2 className="text-sm font-medium">Eingaben</h2>

          {/* Caffeine */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Koffein</p>
            <div className="flex flex-wrap gap-2">
              {CAFFEINE_OPTIONS.map((mg) => (
                <button
                  key={mg}
                  onClick={() =>
                    setCaffeineAmountMg(caffeineAmountMg === mg ? null : mg)
                  }
                  className={cn(
                    "rounded-xl border px-3 py-1.5 text-xs transition-all",
                    caffeineAmountMg === mg
                      ? "border-caution/50 bg-caution/20 text-caution"
                      : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                  )}
                >
                  {mg === 400 ? "400+" : mg === 0 ? "Keine" : `${mg}mg`}
                </button>
              ))}
            </div>
            {caffeineAmountMg !== null && caffeineAmountMg > 0 && (
              <input
                type="text"
                placeholder="Uhrzeit (HH:MM)"
                value={caffeineTime}
                onChange={(e) => setCaffeineTime(e.target.value)}
                className="bg-secondary/50 border-border focus:ring-primary/40 rounded-lg border px-3 py-1.5 text-xs focus:ring-2 focus:outline-none"
              />
            )}
          </div>

          {/* Alcohol */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Alkohol</p>
            <div className="flex flex-wrap gap-2">
              {ALCOHOL_OPTIONS.map((n) => (
                <button
                  key={n}
                  onClick={() =>
                    setAlcoholDrinks(alcoholDrinks === n ? null : n)
                  }
                  className={cn(
                    "rounded-xl border px-3 py-1.5 text-xs transition-all",
                    alcoholDrinks === n
                      ? "border-caution/50 bg-caution/20 text-caution"
                      : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                  )}
                >
                  {n === 5 ? "5+" : n === 0 ? "Keine" : `${n}`}
                </button>
              ))}
            </div>
          </div>

          {/* Nap */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Nickerchen</p>
            <div className="flex flex-wrap gap-2">
              {NAP_OPTIONS.map((min) => (
                <button
                  key={min}
                  onClick={() => setNapMinutes(napMinutes === min ? null : min)}
                  className={cn(
                    "rounded-xl border px-3 py-1.5 text-xs transition-all",
                    napMinutes === min
                      ? "border-info/50 bg-info/20 text-info"
                      : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                  )}
                >
                  {min === 0 ? "Keins" : `${min}m`}
                </button>
              ))}
            </div>
          </div>

          {/* Medications / Supplements */}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Medikamente / Nahrungsergänzung
            </p>
            <input
              type="text"
              placeholder="z. B. Ibuprofen, Magnesium (kommagetrennt)"
              value={medicationsText}
              onChange={(e) => setMedicationsText(e.target.value)}
              className="bg-secondary/50 border-border focus:ring-primary/40 w-full rounded-xl border p-2.5 text-xs focus:ring-2 focus:outline-none"
            />
          </div>
        </div>

        {/* ---- Lifestyle Tags Section ---- */}
        <div className="bg-card space-y-4 rounded-2xl border p-4">
          <h2 className="text-sm font-medium">Lebensstil</h2>

          <div className="grid-metrics">
            {TAGS.map((tag) => {
              const active = tags[tag.key] !== undefined;
              const value = tags[tag.key];

              return (
                <button
                  key={tag.key}
                  onClick={() =>
                    tag.type === "toggle"
                      ? toggleTag(tag.key)
                      : cycleSelectTag(tag.key, tag.options!)
                  }
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-xs transition-all",
                    active
                      ? TAG_COLORS[tag.key]
                      : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                  )}
                >
                  <span className="text-base">
                    <Glyph emoji={tag.emoji} />
                  </span>
                  <span className="font-medium">{tag.label}</span>
                  {active && typeof value === "string" && (
                    <span className="bg-foreground/10 rounded-full px-1.5 py-0.5 text-[10px]">
                      {value}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Notes */}
          <div className="space-y-2">
            <h2 className="text-sm font-medium">Notizen</h2>
            <textarea
              className="bg-secondary/50 border-border focus:ring-primary/40 placeholder:text-muted-foreground w-full rounded-xl border p-3 text-sm focus:ring-2 focus:outline-none"
              rows={3}
              placeholder="Wie fühlst du dich heute?"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {/* ---- Cycle Section (hidden for male profiles) ---- */}
        {showCycleTracking && (
          <div className="bg-card rounded-2xl border p-4">
            <button
              onClick={() => setShowCycle((v) => !v)}
              className="flex w-full items-center justify-between text-sm font-medium"
            >
              <span>Zyklus verfolgen</span>
              <span className="text-muted-foreground text-xs">
                {showCycle ? "▲ Ausblenden" : "▼ Anzeigen"}
              </span>
            </button>

            {showCycle && (
              <div className="mt-4 space-y-3">
                <p className="text-sm font-medium">Menstruationsphase</p>
                <div className="flex flex-wrap gap-2">
                  {MENSTRUAL_PHASES.map((phase) => (
                    <button
                      key={phase.key}
                      onClick={() =>
                        setMenstrualPhase(
                          menstrualPhase === phase.key ? null : phase.key,
                        )
                      }
                      className={cn(
                        "flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs transition-all",
                        menstrualPhase === phase.key
                          ? "border-primary/50 bg-primary/20 text-primary"
                          : "bg-secondary/50 text-muted-foreground hover:bg-secondary border-transparent",
                      )}
                    >
                      <span>
                        <Glyph emoji={phase.emoji} />
                      </span>
                      <span className="font-medium">{phase.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---- Save ---- */}
        <Button
          className="w-full"
          onClick={handleSave}
          disabled={upsertMutation.isPending}
        >
          {upsertMutation.isPending ? "Wird gespeichert…" : "Eintrag speichern"}
        </Button>

        {/* ---- Journal History ---- */}
        <div>
          <h2 className="mb-3 text-sm font-medium">Letzte Einträge</h2>

          {historyQuery.isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="bg-card h-16 animate-pulse rounded-xl border"
                />
              ))}
            </div>
          ) : !historyQuery.data?.length ? (
            <div className="bg-card rounded-xl border p-4">
              <p className="text-muted-foreground text-sm">
                Noch keine Einträge. Starte oben mit deinem Journal!
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {historyQuery.data.map((entry) => {
                const entryTags = entry.tags ?? {};
                const activeTagKeys = Object.keys(entryTags);
                const isActive = entry.date === selectedDate;

                return (
                  // A row, not one big <button>: the delete controls inside
                  // were buttons nested in a button — invalid HTML that broke
                  // hydration.
                  <div
                    key={entry.date}
                    className={cn(
                      "bg-card w-full rounded-xl border p-3 transition-all",
                      isActive && "ring-primary/50 ring-2",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => loadEntry(entry.date)}
                        className="focus-visible:ring-ring min-w-0 flex-1 rounded-md text-left focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <p className="text-sm font-medium">
                          {fmtDate(entry.date, timezone)}
                        </p>

                        {/* Scores summary */}
                        <div className="text-muted-foreground mt-1 flex flex-wrap gap-2 text-xs">
                          {entry.sorenessScore != null && (
                            <span>{entry.sorenessScore}/10</span>
                          )}
                          {entry.moodScore != null && (
                            <span>{entry.moodScore}/10</span>
                          )}
                        </div>

                        {activeTagKeys.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {activeTagKeys.map((key) => {
                              const tagDef = TAGS.find((t) => t.key === key);
                              if (!tagDef) return null;
                              const val = entryTags[key];
                              return (
                                <span
                                  key={key}
                                  className={cn(
                                    "rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                    TAG_COLORS[key] ??
                                      "bg-muted text-muted-foreground",
                                  )}
                                >
                                  <Glyph emoji={tagDef.emoji} />{" "}
                                  {typeof val === "string" ? val : tagDef.label}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {entry.notes && (
                          <p className="text-muted-foreground mt-1 line-clamp-1 text-xs">
                            {entry.notes}
                          </p>
                        )}
                      </button>

                      {/* Delete */}
                      <div className="flex-shrink-0">
                        {deleteConfirm === entry.date ? (
                          <div className="flex gap-1">
                            <Button
                              variant="destructive"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteMutation.mutate({ date: entry.date });
                              }}
                              disabled={deleteMutation.isPending}
                            >
                              Bestätigen
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteConfirm(null);
                              }}
                            >
                              <X aria-label="Abbrechen" />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-muted-foreground hover:text-concern h-7 px-2 text-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirm(entry.date);
                            }}
                          >
                            <Trash2 aria-label="Löschen" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ---- Quick Correlation Preview ---- */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">Korrelations-Insights</h2>
            <Link
              href="/correlations"
              className="text-primary text-xs font-medium"
            >
              Alle ansehen →
            </Link>
          </div>

          {correlationsQuery.isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="bg-card h-14 animate-pulse rounded-xl border"
                />
              ))}
            </div>
          ) : topCorrelations.length === 0 ? (
            <div className="bg-card rounded-xl border p-4">
              <p className="text-muted-foreground text-sm">
                Noch nicht genug Daten für eine Korrelationsanalyse.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {topCorrelations.map((c, i) => (
                <Link
                  key={i}
                  href="/correlations"
                  className={cn(
                    "bg-card flex items-center justify-between rounded-xl border p-3",
                  )}
                >
                  <div>
                    <p className="text-sm font-medium">
                      {c.metricA} {c.metricB}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      r = {fmtNum(c.rValue, 2)} ·{" "}
                      {c.direction === "positive"
                        ? "↑"
                        : c.direction === "negative"
                          ? "↓"
                          : "→"}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium",
                      c.strength === "strong"
                        ? "bg-good/20 text-good"
                        : c.strength === "moderate"
                          ? "bg-caution/20 text-caution"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {strengthLabel(c.strength)}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
