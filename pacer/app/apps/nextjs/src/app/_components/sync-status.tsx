"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { cn } from "@acme/ui";

import { useTRPC } from "~/trpc/react";
import { getIngressUrl } from "./ingress-provider";

type Freshness = "good" | "caution" | "concern";

const DOT: Record<Freshness, string> = {
  good: "bg-good",
  caution: "bg-caution",
  concern: "bg-concern",
};

function relative(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 2) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  const h = Math.round(min / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  return d === 1 ? "vor 1 Tag" : `vor ${d} Tagen`;
}

/**
 * How current the data is, and a button to fetch now. Every page's numbers
 * are only as good as the last sync, so this lives in the app shell rather
 * than on the settings page alone.
 */
export function SyncStatus({ className }: { className?: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const state = useQuery({
    ...trpc.garmin.getSyncState.queryOptions(),
    refetchInterval: 5 * 60_000,
  });
  const [syncing, setSyncing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // While a manual sync runs, poll its status and refresh everything once
  // it finishes.
  useEffect(() => {
    if (!syncing) return;
    const id = setInterval(() => {
      void fetch(getIngressUrl("/api/garmin/sync"))
        .then((r) => r.json() as Promise<{ syncing?: boolean }>)
        .then((s) => {
          if (s.syncing) return;
          setSyncing(false);
          void queryClient.invalidateQueries();
        })
        .catch(() => setSyncing(false));
    }, 3000);
    return () => clearInterval(id);
  }, [syncing, queryClient]);

  const startSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(getIngressUrl("/api/garmin/sync"), {
        method: "POST",
      });
      if (!res.ok) setSyncing(false);
    } catch {
      setSyncing(false);
    }
  };

  const syncedAt = state.data?.syncedAt
    ? new Date(state.data.syncedAt).getTime()
    : null;
  const age = syncedAt != null ? now - syncedAt : null;
  const freshness: Freshness =
    age == null || age > 36 * 3_600_000
      ? "concern"
      : age > 6 * 3_600_000
        ? "caution"
        : "good";
  const label = syncing
    ? "Synchronisiere…"
    : age == null
      ? state.isLoading
        ? "Lade…"
        : "Noch keine Daten"
      : `Daten ${relative(age)}`;

  return (
    <div className={cn("flex items-center gap-2 text-xs", className)}>
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          syncing ? "bg-info animate-pulse" : DOT[freshness],
        )}
      />
      <span className="text-muted-foreground min-w-0 flex-1 truncate">
        {label}
      </span>
      <button
        type="button"
        onClick={() => void startSync()}
        disabled={syncing}
        aria-label="Jetzt synchronisieren"
        title="Jetzt synchronisieren"
        className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
      >
        <RefreshCw className={cn("size-4", syncing && "animate-spin")} />
      </button>
    </div>
  );
}
