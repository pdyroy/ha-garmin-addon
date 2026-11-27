"use client";

import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";

import { toast } from "@acme/ui/toast";

import { flush, subscribe } from "~/lib/offline-queue";
import { useTRPC } from "~/trpc/react";

/** A dead connection hangs far longer than it fails; give up and retry. */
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
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation(
    // "always": without a connection the send must fail at once and leave
    // the retrying to the queue, not sit paused inside react-query.
    trpc.strength.logExercise.mutationOptions({ networkMode: "always" }),
  );

  useEffect(() => {
    const run = () =>
      void flush(async (payload) => {
        try {
          await Promise.race([
            mutateAsync(payload),
            new Promise((_, reject) =>
              setTimeout(reject, SEND_TIMEOUT_MS, new Error("timeout")),
            ),
          ]);
        } catch (err) {
          if (!isRefusal(err)) throw err;
          toast.error(`Nicht gespeichert: ${err.message}`);
          return "refused";
        }
        // Awaited, so the log shows the saved sets before the queued copy goes.
        await queryClient.invalidateQueries(trpc.strength.pathFilter());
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
  }, [mutateAsync, queryClient, trpc]);

  return null;
}
