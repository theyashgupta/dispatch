import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { queueTimeline } from "./queued-messages.js";
const row: QueueRow = {
  id: "one",
  sessionId: "chat:one",
  ownerId: "one",
  files: [],
  state: "waiting",
  position: 1,
  rev: 1,
  holdId: null,
  reason: null,
  text: "hello",
  updatedAt: 100,
};
test("a waiting copy survives a claim and delivery between reads until its user event", () => {
  const first = queueTimeline([row], [], undefined, false);
  const blocked = queueTimeline([row], [], undefined, true, first.claim);
  assert.deepEqual(blocked.rows, [row]);
  const next = queueTimeline([], [], undefined, true, blocked.claim);
  assert.deepEqual(next.events, first.events);
  assert.equal(next.events.length, 1);
  const event = {
    type: "user" as const,
    id: "line",
    seq: 1,
    text: "hello",
    at: new Date(101).toISOString(),
  };
  assert.equal(
    queueTimeline(
      [],
      [{ ...event, text: "other" }],
      undefined,
      true,
      next.claim,
    ).events.length,
    2,
  );
  assert.deepEqual(
    queueTimeline([], [event], undefined, true, next.claim).events,
    [event],
  );
});
test("a hold, failure or remote removal retires a waiting copy", () => {
  const { claim } = queueTimeline([row], [], undefined, false);
  for (const state of ["failed", "held"] as const) {
    const result = queueTimeline(
      [{ ...row, state }],
      [],
      undefined,
      false,
      claim,
    );
    assert.equal(result.events.length, 0);
    assert.equal(result.claim.length, 0);
  }
  assert.equal(
    queueTimeline([], [], undefined, false, claim, [row.id]).events.length,
    0,
  );
});
