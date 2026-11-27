"use client";

import { useEffect, useState } from "react";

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

const NEW_DAY_AFTER_HIDDEN_MS = 3 * 60 * 60 * 1000;

/** Today in the browser's zone — the day the athlete is standing in. */
function todayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

export default function StrengthPage() {
  const [view, setView] = useState<View>("log");
  // The day being logged is today unless another one was picked. "Today" is
  // re-read when the tab comes back after hours in the background, so the
  // morning after does not log into yesterday; a short look at another app
  // around midnight does not split a running session.
  const [today, setToday] = useState(todayIso);
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (Date.now() - hiddenAt > NEW_DAY_AFTER_HIDDEN_MS) {
        setToday(todayIso());
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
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
              onChange={(e) => e.target.value && setPicked(e.target.value)}
              className="bg-card border-input focus-visible:border-ring focus-visible:ring-ring/40 h-11 rounded-md border px-3 text-base outline-none focus-visible:ring-[3px] sm:h-9 sm:text-sm"
            />
            {date !== todayIso() && (
              <button
                type="button"
                onClick={() => {
                  setToday(todayIso());
                  setPicked(null);
                }}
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
            setPicked(day);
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
