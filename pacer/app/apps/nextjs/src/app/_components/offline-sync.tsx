"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";

import { toast } from "@acme/ui/toast";

import { flush, subscribe } from "~/lib/offline-queue";
import { useTRPC, useTRPCClient } from "~/trpc/react";

/** A dead connection hangs far longer than it fails; abort and retry. */
const SEND_TIMEOUT_MS = 15_000;
const RETRY_EVERY_MS = 20_000;

/** The server understood the save and said no — retrying cannot help. */
function isRefusal(err: unknown): err is TRPCClientError<never> {
  if (!(err instanceof TRPCClientError)) return false;
  const status = (err.data as { httpStatus?: number } | null | undefined)
    ?.httpStatus;
  return status !== undefined && [400, 404, 413, 422].includes(status);
}

/**
 * Sends the strength log's offline queue. Mounted once by the root layout,
 * not by the log: sets ticked without a connection are sent from whichever
 * page is opened next, not only when the log happens to be on screen again.
 */
export function OfflineSync() {
  const trpc = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();

  useEffect(() => {
    const run = () =>
      void flush(async (payload) => {
        try {
          // Aborted, not merely abandoned: a request left hanging could
          // still arrive after a newer save of the same exercise and, the
          // save being a replace, put the older sets back.
          await client.strength.logExercise.mutate(payload, {
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
        } catch (err) {
          if (!isRefusal(err)) throw err;
          toast.error(`Nicht gespeichert: ${err.message}`);
          return "refused";
        }
        // Everything under strength.* is out of date now, but only the day
        // is fetched again here — awaited, so the log shows the saved sets
        // before the queued copy goes. History and records reload when they
        // are next looked at; refetching them per tick would hold up the
        // queue on exactly the connection it exists for.
        void queryClient.invalidateQueries({
          ...trpc.strength.pathFilter(),
          refetchType: "none",
        });
        await queryClient.refetchQueries({
          ...trpc.strength.day.pathFilter(),
          type: "active",
        });
        return "saved";
      });

    run();
    const unsubscribe = subscribe(run);
    const timer = setInterval(run, RETRY_EVERY_MS);
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [client, queryClient, trpc]);

  return null;
}
