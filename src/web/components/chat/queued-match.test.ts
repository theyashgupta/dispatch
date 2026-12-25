import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { queueTimeline } from "./queued-messages.js";
const first: QueueRow = {
  ownerId: "one",
  sessionId: "chat:one",
  id: "a",
  text: "yes",
  files: [],
  state: "waiting",
  holdId: null,
  reason: null,
  position: 1,
  rev: 1,
  updatedAt: 100,
};
const event = {
  id: "line",
  type: "user" as const,
  seq: 1,
  text: "yes",
  at: new Date(200).toISOString(),
};

test("an image-only waiting copy retires on the image event after delivery", () => {
  const image = {
    ...first,
    text: "",
    files: [{ kind: "image", name: "test.png" }],
  };
  const { claim } = queueTimeline([image], [], undefined, false);
  assert.equal(claim.length, 1);
  const events = [{ ...event, text: "[image]" }];
  assert.deepEqual(
    queueTimeline([], events, undefined, true, claim).events,
    events,
  );
});
test("the first user event cannot retire an equal message still waiting", () => {
  const second = { ...first, id: "b", position: 2 };
  const { claim } = queueTimeline([first, second], [], undefined, false);
  const next = queueTimeline([second], [event], undefined, false, claim);
  assert.deepEqual(
    next.claim.map((r) => r.id),
    ["b"],
  );
  assert.deepEqual(
    next.events.map((e) => e.id),
    ["line", "queue-b"],
  );
});
