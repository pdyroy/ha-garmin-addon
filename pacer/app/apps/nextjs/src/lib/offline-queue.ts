import type { RouterInputs } from "@acme/api";

// ---------------------------------------------------------------------------
// Offline queue for the strength log
// ---------------------------------------------------------------------------
//
// A gym is where the connection drops. Every save of the log goes through
// this queue: it is written to the device first and sent second, so a set
// ticked without a connection is neither lost nor rolled back.
//
// It can be this small because `strength.logExercise` *replaces* one
// exercise's sets for one day. The queue therefore keeps only the latest
// payload per exercise and day, and sending one twice does no harm.
//
// ponytail: last write wins — a save queued here overwrites an edit made to
// the same exercise and day on another device in the meantime. Send a
// timestamp and compare on the server if two devices ever log in parallel.

export type QueuedLog = RouterInputs["strength"]["logExercise"];

export interface QueueState {
  /** Latest unsent payload per exercise and day, keyed by `queueKey`. */
  queue: Record<string, QueuedLog>;
  /** The last attempt to send found no connection. */
  stalled: boolean;
  /** Counts saves the server refused; the log re-reads its rows when it moves. */
  epoch: number;
}

const STORAGE_KEY = "pacer.strength-queue";
const EMPTY: QueueState = { queue: {}, stalled: false, epoch: 0 };

function load(): QueueState["queue"] {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    // Anything malformed in here is refused by the server and then dropped.
    return stored && typeof stored === "object"
      ? (stored as QueueState["queue"])
      : {};
  } catch {
    // No storage (server render, private mode): the queue lives in memory.
    return {};
  }
}

let state: QueueState = { ...EMPTY, queue: load() };
let busy = false;
const listeners = new Set<() => void>();

function update(next: Partial<QueueState>) {
  state = { ...state, ...next };
  if (next.queue) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.queue));
    } catch {
      // See load(): still queued, just not across a reload.
    }
  }
  listeners.forEach((listener) => listener());
}

export function queueKey(log: { date: string; exerciseId: string }): string {
  return `${log.date}|${log.exerciseId}`;
}

export function enqueue(payload: QueuedLog) {
  update({ queue: { ...state.queue, [queueKey(payload)]: payload } });
}

/** For `useSyncExternalStore`. */
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const getQueueState = () => state;
export const getServerQueueState = () => EMPTY;

/**
 * Send what is queued, oldest first, one at a time.
 *
 * `send` resolves once the server has answered — "saved", or "refused" when
 * it understood the save and said no — and throws when there was no answer.
 * Only an answer takes a payload out of the queue; without one everything
 * stays for the next attempt.
 */
export async function flush(
  send: (payload: QueuedLog) => Promise<"saved" | "refused">,
) {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const key = Object.keys(state.queue)[0];
      const payload = key === undefined ? undefined : state.queue[key];
      if (key === undefined || payload === undefined) return;

      let answer: "saved" | "refused";
      try {
        answer = await send(payload);
      } catch {
        update({ stalled: true });
        return;
      }

      // The same exercise may have been saved again while this was in
      // flight. That newer payload stays queued and goes out next.
      const { [key]: current, ...rest } = state.queue;
      update({
        queue: current === payload ? rest : state.queue,
        stalled: false,
        epoch: state.epoch + (answer === "refused" ? 1 : 0),
      });
    }
  } finally {
    busy = false;
  }
}
