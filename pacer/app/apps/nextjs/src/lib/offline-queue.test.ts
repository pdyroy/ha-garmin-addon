import { describe, expect, it } from "vitest";

import type { QueuedLog } from "./offline-queue";
import { enqueue, flush, getQueueState } from "./offline-queue";

const log = (exerciseId: string, reps: number): QueuedLog => ({
  date: "2026-11-27",
  exerciseId,
  sets: [{ reps, weightKg: 60 }],
});

const queued = () => Object.values(getQueueState().queue);

// The queue is one module-level store; every case leaves it empty.
describe("offline queue", () => {
  it("keeps only the latest save per exercise and sends it", async () => {
    enqueue(log("squat", 5));
    enqueue(log("squat", 6));
    enqueue(log("bench-press", 8));

    const sent: QueuedLog[] = [];
    await flush((payload) => {
      sent.push(payload);
      return Promise.resolve("saved");
    });

    expect(sent).toEqual([log("squat", 6), log("bench-press", 8)]);
    expect(queued()).toEqual([]);
  });

  it("keeps everything when there is no connection", async () => {
    enqueue(log("squat", 5));
    await flush(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(queued()).toEqual([log("squat", 5)]);
    expect(getQueueState().stalled).toBe(true);

    await flush(() => Promise.resolve("saved"));
    expect(queued()).toEqual([]);
    expect(getQueueState().stalled).toBe(false);
  });

  it("sends a save that was queued while the previous one was in flight", async () => {
    enqueue(log("squat", 5));

    const sent: number[] = [];
    await flush((payload) => {
      sent.push(payload.sets[0]?.reps ?? 0);
      // The athlete ticks the next set before the first answer is back.
      if (sent.length === 1) enqueue(log("squat", 6));
      return Promise.resolve("saved");
    });

    expect(sent).toEqual([5, 6]);
    expect(queued()).toEqual([]);
  });

  it("drops a refused save and tells the log to re-read", async () => {
    const before = getQueueState().epoch;
    enqueue(log("deleted-exercise", 5));
    await flush(() => Promise.resolve("refused"));

    expect(queued()).toEqual([]);
    expect(getQueueState().epoch).toBe(before + 1);
  });
});
