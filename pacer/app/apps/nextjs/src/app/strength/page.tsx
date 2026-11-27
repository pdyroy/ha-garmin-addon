"use client";

import { useState } from "react";

import { PageShell } from "~/components/page-shell";
import { Segmented } from "~/components/segmented";
import { StrengthExercises } from "./exercises";
import { StrengthHistory } from "./history";
import { StrengthLog } from "./log";

// ---------------------------------------------------------------------------
// Kraft — the lifting log
// ---------------------------------------------------------------------------
//
// Three views of the same sets: the session being logged, the history it adds
// up to, and each exercise on its own. Garmin records that a strength session
// happened and, unless sets were entered on the watch, nothing about what was
// in it — so this is where that lives.

type View = "log" | "history" | "exercises";

/** Today in the browser's zone — the day the athlete is standing in. */
function todayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

export default function StrengthPage() {
  const [view, setView] = useState<View>("log");
  const [date, setDate] = useState(todayIso);
  const [exerciseId, setExerciseId] = useState<string | null>(null);

  const openExercise = (id: string) => {
    setExerciseId(id);
    setView("exercises");
  };

  return (
    <PageShell
      density="data"
      title="Kraft"
      actions={
        <Segmented
          label="Ansicht"
          value={view}
          onChange={setView}
          options={[
            { value: "log", label: "Einheit" },
            { value: "history", label: "Verlauf" },
            { value: "exercises", label: "Übungen" },
          ]}
        />
      }
    >
      {view === "log" && (
        <>
          <label className="mx-auto mb-4 flex max-w-2xl items-center gap-3 text-sm">
            <span className="text-muted-foreground">Einheit vom</span>
            <input
              type="date"
              value={date}
              max={todayIso()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="bg-card border-input focus-visible:border-ring focus-visible:ring-ring/40 h-11 rounded-md border px-3 text-base outline-none focus-visible:ring-[3px] sm:h-9 sm:text-sm"
            />
            {date !== todayIso() && (
              <button
                type="button"
                onClick={() => setDate(todayIso())}
                className="text-primary min-h-8 text-sm hover:underline"
              >
                Heute
              </button>
            )}
          </label>
          <StrengthLog key={date} date={date} onOpenExercise={openExercise} />
        </>
      )}
      {view === "history" && (
        <StrengthHistory
          onOpenExercise={openExercise}
          onOpenDay={(day) => {
            setDate(day);
            setView("log");
          }}
        />
      )}
      {view === "exercises" && (
        <StrengthExercises exerciseId={exerciseId} onSelect={setExerciseId} />
      )}
    </PageShell>
  );
}
