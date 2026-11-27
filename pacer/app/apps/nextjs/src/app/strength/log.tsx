"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Trash2, Trophy, Watch, X } from "lucide-react";

import type { RouterOutputs } from "@acme/api";
import type { MovementPattern, StrengthRecordKind } from "@acme/engine";
import {
  MAX_SETS_PER_EXERCISE,
  MOVEMENT_PATTERNS,
  PATTERN_LABELS,
} from "@acme/engine";
import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { toast } from "@acme/ui/toast";

import { formatDateInTz, useUserTimezone } from "~/lib/format-date";
import {
  decimalInputValue,
  fmtInt,
  fmtKg,
  parseDecimal,
} from "~/lib/format-number";
import {
  enqueue,
  getQueueState,
  getServerQueueState,
  queueKey,
  subscribe,
} from "~/lib/offline-queue";
import { useTRPC } from "~/trpc/react";

// ---------------------------------------------------------------------------
// The session log — built for a phone on a gym floor
// ---------------------------------------------------------------------------
//
// One block per exercise, one row per set. Every row is pre-filled with what
// was lifted last time, so the common case — same weight, same reps — is a
// single tap on the tick. A ticked row is a saved row; there is no separate
// save step to forget on the way out.
//
// Saving means the offline queue (lib/offline-queue.ts): the set is on the
// device at once and reaches the server when there is a connection. The day
// shown here is the server's, with whatever is still queued laid over it.

type DayEntry = RouterOutputs["strength"]["day"][number];

const RECORD_LABELS: Record<StrengthRecordKind, string> = {
  weight: "Gewicht",
  e1rm: "1RM (geschätzt)",
  reps: "Wiederholungen",
  volume: "Volumen",
};

/**
 * The records one session broke, as a phrase. A heavier bar nearly always
 * raises the estimated 1RM with it, so the estimate is only named when it
 * rose on its own.
 */
export function recordText(kinds: StrengthRecordKind[]): string {
  return kinds
    .filter((k) => k !== "e1rm" || !kinds.includes("weight"))
    .map((k) => RECORD_LABELS[k])
    .join(", ");
}

/** "1 Satz", "3 Sätze". */
export function setCount(n: number): string {
  return `${n} ${n === 1 ? "Satz" : "Sätze"}`;
}

/** One logged set as text: "92,5 × 5", "8", "24 kg · 40 s". */
export function setText(set: {
  reps: number;
  weightKg: number | null;
  durationSeconds: number | null;
}): string {
  if (set.durationSeconds != null) {
    return set.weightKg != null
      ? `${fmtKg(set.weightKg)} kg · ${set.durationSeconds} s`
      : `${set.durationSeconds} s`;
  }
  return set.weightKg != null
    ? `${fmtKg(set.weightKg)} × ${set.reps}`
    : String(set.reps);
}

/** Holds and carries are measured in seconds, not repetitions. */
function isTimed(entry: { exerciseId: string; pattern: string | null }) {
  return (
    entry.pattern === "carry" ||
    entry.exerciseId === "plank" ||
    entry.exerciseId === "side-plank"
  );
}

interface Row {
  weight: string;
  /** Repetitions, or seconds for a timed exercise. */
  count: string;
  rpe: string;
  done: boolean;
  /**
   * What a saved set holds in the dimension this form does not show:
   * repetitions on a timed exercise, seconds on any other. Sets from the
   * watch or an older version can carry both, and a save sends every set of
   * the exercise again — without this it would overwrite them.
   */
  kept?: number | null;
}

const FIELD =
  "bg-background border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full min-w-0 rounded-md border px-2 text-center text-base tabular-nums outline-none focus-visible:ring-[3px] disabled:opacity-60";
// The placeholder is last session's value and is meant to be read, so it gets
// the small-print colour (≥ 4.5:1), not the browser's half-transparent default.

// ---------------------------------------------------------------------------
// One exercise
// ---------------------------------------------------------------------------

function ExerciseBlock({
  entry,
  date,
  plannedSets,
  onTouch,
  onRemove,
  onOpen,
}: {
  entry: DayEntry;
  date: string;
  plannedSets: number | undefined;
  /** Called before every save, so the day keeps showing this exercise. */
  onTouch: () => void;
  onRemove: () => void;
  onOpen: () => void;
}) {
  const timezone = useUserTimezone();
  const timed = isTimed(entry);

  // Initialised once from what is saved: after that this block is the source
  // of truth for its rows, so a refetch never overwrites a half-typed set.
  const [rows, setRows] = useState<Row[]>(() => {
    if (entry.sets.length > 0) {
      return entry.sets.map((set) => ({
        weight: decimalInputValue(set.weightKg),
        count: String(timed ? (set.durationSeconds ?? "") : set.reps),
        rpe: decimalInputValue(set.rpe),
        done: true,
        kept: timed ? set.reps : set.durationSeconds,
      }));
    }
    const count = plannedSets ?? entry.previous?.sets.length ?? 3;
    return Array.from({ length: count }, () => ({
      weight: "",
      count: "",
      rpe: "",
      done: false,
    }));
  });

  // Records arrive with the day once a save has reached the server — which
  // may be minutes after the tick, when the connection is back.
  const announced = useRef(entry.records);
  useEffect(() => {
    const fresh = entry.records.filter((r) => !announced.current.includes(r));
    if (fresh.length > 0) {
      toast.success(`Neuer Rekord · ${entry.name}: ${recordText(fresh)}`);
    }
    announced.current = entry.records;
  }, [entry.records, entry.name]);

  /** What an untouched field of this row stands for: last time, or the row above. */
  function fallback(
    index: number,
    from: Row[],
  ): { weight: string; count: string } {
    const last = entry.previous?.sets[index];
    if (last) {
      return {
        weight: decimalInputValue(last.weightKg),
        count: String(timed ? (last.durationSeconds ?? "") : last.reps),
      };
    }
    const above = from[index - 1];
    return above
      ? { weight: above.weight, count: above.count }
      : { weight: "", count: "" };
  }

  function persist(next: Row[]) {
    // Un-ticking the last saved set leaves the exercise with nothing in the
    // log; without this it would drop out of the day mid-edit.
    onTouch();
    setRows(next);
    enqueue({
      date,
      exerciseId: entry.exerciseId,
      sets: next
        .filter((row) => row.done)
        .map((row) => {
          const count = parseDecimal(row.count);
          return {
            weightKg: parseDecimal(row.weight),
            reps: timed ? (row.kept ?? 1) : (count ?? 1),
            durationSeconds: timed ? count : (row.kept ?? null),
            rpe: parseDecimal(row.rpe),
          };
        }),
    });
  }

  function toggle(index: number) {
    const row = rows[index]!;
    if (row.done) {
      persist(rows.map((r, i) => (i === index ? { ...r, done: false } : r)));
      return;
    }

    const filled = fallback(index, rows);
    const weightText = row.weight.trim() || filled.weight;
    const countText = row.count.trim() || filled.count;
    const weight = parseDecimal(weightText);
    const count = parseDecimal(countText);
    const rpe = parseDecimal(row.rpe);
    const unit = timed ? "Sekunden" : "Wiederholungen";

    if (count == null) {
      toast.error(`Satz ${index + 1}: ${unit} fehlen`);
      return;
    }
    if (!Number.isInteger(count) || count < 1 || count > (timed ? 3600 : 500)) {
      toast.error(`Satz ${index + 1}: ${unit} müssen eine ganze Zahl sein`);
      return;
    }
    if (
      weight != null &&
      (Number.isNaN(weight) || weight < 0 || weight > 1000)
    ) {
      toast.error(`Satz ${index + 1}: Gewicht ist keine Zahl — z. B. 62,5`);
      return;
    }
    if (rpe != null && (Number.isNaN(rpe) || rpe < 1 || rpe > 10)) {
      toast.error(`Satz ${index + 1}: RPE muss zwischen 1 und 10 liegen`);
      return;
    }

    persist(
      rows.map((r, i) =>
        i === index
          ? { ...r, weight: weightText, count: countText, done: true }
          : r,
      ),
    );
  }

  function edit(
    index: number,
    field: "weight" | "count" | "rpe",
    value: string,
  ) {
    const wasDone = rows[index]!.done;
    const next = rows.map((r, i) =>
      i === index ? { ...r, [field]: value, done: false } : r,
    );
    // Changing a saved set takes its tick away, and the save with it: the log
    // never holds a number other than the one on screen.
    if (wasDone) persist(next);
    else setRows(next);
  }

  const cols =
    "grid grid-cols-[1.5rem_1fr_1fr_3.25rem_2.75rem] items-center gap-2";

  return (
    <section className="panel">
      <header className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className="font-medium">
            <button
              type="button"
              onClick={onOpen}
              className="hover:text-primary focus-visible:ring-ring rounded-sm text-left underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
            >
              {entry.name}
            </button>
          </h3>
          <p className="caption mt-0.5">
            {entry.previous ? (
              <>
                Zuletzt{" "}
                {formatDateInTz(entry.previous.date, timezone, {
                  day: "numeric",
                  month: "short",
                })}
                :{" "}
                <span className="tabular-nums">
                  {entry.previous.sets.map(setText).join(" · ")}
                </span>
              </>
            ) : (
              "Zum ersten Mal im Log"
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${entry.name} aus der Einheit entfernen`}
          className="text-muted-foreground hover:text-concern hover:bg-accent focus-visible:ring-ring -mt-1.5 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </header>

      {entry.records.length > 0 && (
        <p className="text-good mx-4 mt-2 flex items-center gap-1.5 text-xs font-medium">
          <Trophy className="size-3.5 shrink-0" aria-hidden />
          Rekord: {recordText(entry.records)}
        </p>
      )}

      <div className="mt-3 space-y-1.5 px-4 pb-4">
        <div className={cn(cols, "caption text-center")} aria-hidden>
          <span>Satz</span>
          <span>kg</span>
          <span>{timed ? "Sek." : "Wdh."}</span>
          <span>RPE</span>
          <span />
        </div>
        {rows.map((row, index) => {
          const hint = fallback(index, rows);
          return (
            <div key={index} className={cols}>
              <span className="caption text-center tabular-nums">
                {index + 1}
              </span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={row.weight}
                placeholder={hint.weight || "—"}
                onChange={(e) => edit(index, "weight", e.target.value)}
                aria-label={`Satz ${index + 1}: Gewicht in kg`}
                className={cn(FIELD, row.done && "border-good/50 bg-good/10")}
              />
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={row.count}
                placeholder={hint.count || "—"}
                onChange={(e) => edit(index, "count", e.target.value)}
                aria-label={`Satz ${index + 1}: ${timed ? "Sekunden" : "Wiederholungen"}`}
                className={cn(FIELD, row.done && "border-good/50 bg-good/10")}
              />
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={row.rpe}
                placeholder="—"
                onChange={(e) => edit(index, "rpe", e.target.value)}
                aria-label={`Satz ${index + 1}: RPE, optional`}
                className={cn(FIELD, row.done && "border-good/50 bg-good/10")}
              />
              <button
                type="button"
                onClick={() => toggle(index)}
                aria-pressed={row.done}
                aria-label={
                  row.done
                    ? `Satz ${index + 1} gespeichert — antippen zum Zurücknehmen`
                    : `Satz ${index + 1} abhaken und speichern`
                }
                className={cn(
                  "focus-visible:ring-ring flex size-11 items-center justify-center rounded-md border transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  row.done
                    ? "bg-good border-good text-card"
                    : "border-input text-muted-foreground hover:border-good hover:text-good",
                )}
              >
                <Check className="size-5" aria-hidden />
              </button>
            </div>
          );
        })}

        {rows.length < MAX_SETS_PER_EXERCISE && (
          <button
            type="button"
            onClick={() =>
              setRows([
                ...rows,
                { weight: "", count: "", rpe: "", done: false },
              ])
            }
            className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring mt-1 flex h-11 w-full items-center justify-center gap-1.5 rounded-md border border-dashed text-sm focus-visible:ring-2 focus-visible:outline-none"
          >
            <Plus className="size-4" aria-hidden /> Satz
          </button>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Exercise picker
// ---------------------------------------------------------------------------

function ExercisePicker({
  open,
  onClose,
  onPick,
  exclude,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (exerciseId: string) => void;
  exclude: string[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [pattern, setPattern] = useState<MovementPattern | "">("");
  const exercises = useQuery(trpc.strength.exercises.queryOptions());

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const create = useMutation(
    trpc.strength.createExercise.mutationOptions({
      onSuccess: (result) => {
        void queryClient.invalidateQueries(
          trpc.strength.exercises.pathFilter(),
        );
        pick(result.id);
      },
      onError: (err) => toast.error(err.message),
    }),
  );

  function pick(id: string) {
    setQuery("");
    setPattern("");
    onPick(id);
  }

  const needle = query.trim().toLowerCase();
  const matches = (exercises.data ?? []).filter(
    (e) => !exclude.includes(e.id) && e.name.toLowerCase().includes(needle),
  );
  const exact = (exercises.data ?? []).some(
    (e) => e.name.toLowerCase() === needle,
  );

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="picker-title"
      className="bg-popover text-popover-foreground backdrop:bg-scrim m-auto h-[85dvh] w-full max-w-md rounded-xl border p-0 shadow-xl max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-2 border-b py-2 pr-2 pl-4">
          <h2 id="picker-title" className="text-sm font-medium">
            Übung hinzufügen
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex size-11 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="border-b p-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Übung suchen oder neu benennen"
            aria-label="Übung suchen"
            autoFocus
            className={cn(FIELD, "px-3 text-left")}
          />
        </div>

        <ul className="flex-1 divide-y overflow-y-auto">
          {matches.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => pick(e.id)}
                className="hover:bg-accent focus-visible:bg-accent flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm outline-none"
              >
                <span>{e.name}</span>
                <span className="caption shrink-0">
                  {e.pattern
                    ? PATTERN_LABELS[e.pattern]
                    : e.custom
                      ? "Eigene Übung"
                      : "Isolation"}
                </span>
              </button>
            </li>
          ))}
          {exercises.isLoading && (
            <li className="caption p-4">Lade Übungen…</li>
          )}
          {!exercises.isLoading &&
            matches.length === 0 &&
            needle.length < 2 && (
              <li className="caption p-4">
                Alle Übungen sind schon in der Einheit.
              </li>
            )}
        </ul>

        {needle.length >= 2 && !exact && (
          <form
            className="space-y-2 border-t p-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate({ name: query.trim(), pattern: pattern || null });
            }}
          >
            <p className="text-sm">
              „{query.trim()}“ gibt es noch nicht. Als eigene Übung anlegen:
            </p>
            <div className="flex gap-2">
              <select
                value={pattern}
                onChange={(e) =>
                  setPattern(e.target.value as MovementPattern | "")
                }
                aria-label="Bewegungsmuster"
                className={cn(FIELD, "flex-1 px-2 text-left text-sm")}
              >
                <option value="">Kein Muster (Isolation)</option>
                {MOVEMENT_PATTERNS.map((p) => (
                  <option key={p} value={p}>
                    {PATTERN_LABELS[p]}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                className="h-11"
                disabled={create.isPending}
              >
                Anlegen
              </Button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// The day
// ---------------------------------------------------------------------------

/** Mounted with `key={date}`, so picking another day starts from a clean slate. */
export function StrengthLog({
  date,
  onOpenExercise,
}: {
  date: string;
  onOpenExercise: (exerciseId: string) => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  // Exercises added to the session that have no saved set yet, and how many
  // rows a routine asked for.
  const [pending, setPending] = useState<string[]>([]);
  const [planned, setPlanned] = useState<Record<string, number>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [routineName, setRoutineName] = useState("");
  const { queue, stalled, epoch } = useSyncExternalStore(
    subscribe,
    getQueueState,
    getServerQueueState,
  );

  const day = useQuery(
    // No retries: the catalogue and the last known day stand in at once.
    trpc.strength.day.queryOptions({ date, pending }, { retry: false }),
  );
  const catalogue = useQuery(trpc.strength.exercises.queryOptions());
  const routines = useQuery(trpc.strength.routines.queryOptions());
  const overview = useQuery(trpc.strength.overview.queryOptions());

  // The last day the server returned. Adding an exercise asks for the day
  // again, and without a connection that request fails with nothing to show.
  const [known, setKnown] = useState(day.data);
  if (day.data && day.data !== known) setKnown(day.data);

  const refresh = () =>
    void queryClient.invalidateQueries(trpc.strength.pathFilter());

  const saveRoutine = useMutation(
    trpc.strength.saveRoutine.mutationOptions({
      onSuccess: () => {
        toast.success("Routine gespeichert");
        setRoutineName("");
        refresh();
      },
      onError: (err) => toast.error(err.message),
    }),
  );
  const deleteRoutine = useMutation(
    trpc.strength.deleteRoutine.mutationOptions({ onSuccess: refresh }),
  );
  const importGarmin = useMutation(
    trpc.strength.importGarmin.mutationOptions({
      onSuccess: (result) => {
        toast.success(
          result.sets > 0
            ? `${result.sets} Sätze aus ${result.sessions} Garmin-Einheiten übernommen`
            : "Keine neuen Garmin-Sätze gefunden",
        );
        refresh();
      },
      onError: (err) => toast.error(err.message),
    }),
  );

  // The server's day with the queue laid over it: sets still waiting to be
  // sent count as logged. An exercise the server cannot be asked about is
  // shown from the catalogue, without its previous session — but only then:
  // with a connection the block waits for the day, which says how many sets
  // there were last time.
  const unreachable = stalled || !day.isFetching;
  const entries = useMemo(() => {
    const base = day.data ?? known ?? [];
    const waiting = Object.values(queue).filter((log) => log.date === date);
    const ids = new Set([
      ...base.map((e) => e.exerciseId),
      ...pending,
      ...waiting.map((log) => log.exerciseId),
    ]);
    return [...ids].flatMap((exerciseId): DayEntry[] => {
      const exercise = catalogue.data?.find((e) => e.id === exerciseId);
      const entry =
        base.find((e) => e.exerciseId === exerciseId) ??
        (unreachable &&
          exercise && {
            exerciseId,
            name: exercise.name,
            pattern: exercise.pattern,
            sets: [],
            previous: null,
            records: [],
          });
      if (!entry) return [];
      const sets =
        queue[queueKey({ date, exerciseId })]?.sets.map((set) => ({
          reps: set.reps,
          weightKg: set.weightKg ?? null,
          durationSeconds: set.durationSeconds ?? null,
          rpe: set.rpe ?? null,
        })) ?? entry.sets;
      return sets.length > 0 || pending.includes(exerciseId)
        ? [{ ...entry, sets }]
        : [];
    });
  }, [day.data, known, queue, date, pending, catalogue.data, unreachable]);
  const loading = day.isLoading && known === undefined && entries.length === 0;
  const unsent = Object.keys(queue).length;
  const logged = entries.filter((e) => e.sets.length > 0);
  const totals = logged.reduce(
    (sum, e) => ({
      sets: sum.sets + e.sets.length,
      volume:
        sum.volume + e.sets.reduce((v, s) => v + (s.weightKg ?? 0) * s.reps, 0),
    }),
    { sets: 0, volume: 0 },
  );
  const garminPending = overview.data?.garminPending ?? 0;

  function startRoutine(routine: NonNullable<typeof routines.data>[number]) {
    setPlanned(
      Object.fromEntries(routine.exercises.map((e) => [e.exerciseId, e.sets])),
    );
    setPending(routine.exercises.map((e) => e.exerciseId));
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {logged.length > 0 && (
        <p className="caption tabular-nums">
          {logged.length} {logged.length === 1 ? "Übung" : "Übungen"} ·{" "}
          {setCount(totals.sets)} · {fmtInt(totals.volume)} kg bewegt
        </p>
      )}

      {stalled && unsent > 0 && (
        <p role="status" className="text-caution text-sm text-pretty">
          Keine Verbindung. {unsent}{" "}
          {unsent === 1 ? "Übung ist" : "Übungen sind"} auf diesem Gerät
          gespeichert und {unsent === 1 ? "wird" : "werden"} nachgetragen,
          sobald Pacer wieder erreichbar ist.
        </p>
      )}

      {loading ? (
        <div className="panel bg-muted h-48 animate-pulse" aria-busy="true" />
      ) : (
        entries.map((entry) => (
          <ExerciseBlock
            // A refused save moves the epoch: every block re-reads its rows.
            key={`${entry.exerciseId}:${epoch}`}
            entry={entry}
            date={date}
            plannedSets={planned[entry.exerciseId]}
            onOpen={() => onOpenExercise(entry.exerciseId)}
            onTouch={() =>
              setPending((p) =>
                p.includes(entry.exerciseId) ? p : [...p, entry.exerciseId],
              )
            }
            onRemove={() => {
              setPending((p) => p.filter((id) => id !== entry.exerciseId));
              if (entry.sets.length > 0) {
                enqueue({ date, exerciseId: entry.exerciseId, sets: [] });
              }
            }}
          />
        ))
      )}

      {!loading && entries.length === 0 && (
        <section className="panel p-5">
          <h2 className="font-medium">Noch nichts eingetragen</h2>
          <p className="text-muted-foreground mt-1 text-sm text-pretty">
            Starte eine Routine oder füge die erste Übung hinzu. Jeder Satz ist
            mit den Werten vom letzten Mal vorbelegt — ein Tipp auf den Haken
            speichert ihn.
          </p>
          {routines.data && routines.data.length > 0 && (
            <ul className="mt-4 divide-y border-y">
              {routines.data.map((routine) => (
                <li key={routine.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startRoutine(routine)}
                    className="hover:bg-accent focus-visible:bg-accent min-h-14 min-w-0 flex-1 px-1 py-2 text-left outline-none"
                  >
                    <span className="block text-sm font-medium">
                      {routine.name}
                    </span>
                    <span className="caption block truncate">
                      {routine.exercises.map((e) => e.name).join(" · ")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteRoutine.mutate({ id: routine.id })}
                    aria-label={`Routine ${routine.name} löschen`}
                    className="text-muted-foreground hover:text-concern hover:bg-accent focus-visible:ring-ring flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <Button className="h-11 flex-1" onClick={() => setPickerOpen(true)}>
          <Plus aria-hidden /> Übung hinzufügen
        </Button>
        {garminPending > 0 && (
          <Button
            variant="outline"
            className="h-11"
            onClick={() => importGarmin.mutate()}
            disabled={importGarmin.isPending}
          >
            <Watch aria-hidden />
            {importGarmin.isPending
              ? "Importiere…"
              : `${garminPending} von Garmin übernehmen`}
          </Button>
        )}
      </div>

      {logged.length > 0 && (
        <form
          className="flex gap-2 border-t pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveRoutine.mutate({
              name: routineName,
              exercises: logged.map((entry) => ({
                exerciseId: entry.exerciseId,
                sets: entry.sets.length,
              })),
            });
          }}
        >
          <input
            type="text"
            value={routineName}
            onChange={(e) => setRoutineName(e.target.value)}
            placeholder="Diese Einheit als Routine speichern, z. B. Push"
            aria-label="Name der Routine"
            maxLength={80}
            className={cn(FIELD, "flex-1 px-3 text-left text-sm")}
          />
          <Button
            type="submit"
            variant="outline"
            className="h-11"
            disabled={routineName.trim() === "" || saveRoutine.isPending}
          >
            Speichern
          </Button>
        </form>
      )}

      <ExercisePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        exclude={entries.map((e) => e.exerciseId)}
        onPick={(id) => {
          setPending((p) => [...p, id]);
          setPickerOpen(false);
        }}
      />
    </div>
  );
}
