import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { queueTimeline, queuePreview } from "./queued-messages.js";

const row: QueueRow = {
  id: "new",
  ownerId: "owner",
  sessionId: "chat:owner",
  state: "sending",
  text: "hello",
  files: [{ name: "notes.txt", kind: "file" }],
  updatedAt: 1000,
  position: 1,
  rev: 2,
  reason: null,
  holdId: null,
};
const event = {
  id: "transcript",
  seq: 2,
  type: "user" as const,
  text: "hello",
  at: new Date(999).toISOString(),
};

test("an earlier equal user event cannot hide a sending row, even if the clock is off", () => {
  const view = queueTimeline([row], [event], undefined, true);
  assert.deepEqual(
    view.events.map((e) => e.id),
    ["transcript", "queue-new"],
  );
  assert.equal(queuePreview(view.rows, false).count, 0);
  assert.equal(queueTimeline([row], [], undefined, true).events.length, 1);
  assert.equal(
    queueTimeline([row], [{ ...event, at: undefined }], undefined, true).events
      .length,
    2,
  );
  assert.equal(
    queueTimeline(
      [row],
      [{ ...event, type: "assistant", at: new Date(2000).toISOString() }],
      undefined,
      true,
    ).events.length,
    2,
  );
});
test("a user event at or after claim replaces the sending row without a text match", () => {
  for (const time of [1000, 1001]) {
    const events = [
      {
        ...event,
        at: new Date(time).toISOString(),
        text: "hello\nAttached files: notes.txt",
      },
    ];
    assert.deepEqual(
      queueTimeline([row], events, undefined, true).events,
      events,
    );
  }
});
test("the first waiting row moves out of the list only when idle without a request", () => {
  const waiting = { ...row, state: "waiting" as const };
  const rows = [waiting, { ...waiting, id: "second" }];
  const view = queueTimeline(rows, [], undefined, false);
  assert.equal(view.starting, true);
  assert.equal(view.events.length, 1);
  assert.deepEqual(view.rows, [rows[1]]);
  assert.deepEqual(queueTimeline(rows, [], undefined, true).rows, rows);
  assert.equal(
    queueTimeline([waiting], [], waiting.id, false).events.length,
    0,
  );
  assert.equal(queueTimeline([row], [], row.id, true).events.length, 0);
});
test("held actions follow the visible turn and default to idle", () => {
  const held = { ...row, state: "held" as const };
  assert.equal(
    queuePreview([held], false, true).visible[0].presentation.send,
    "Send next",
  );
  assert.equal(
    queuePreview([held], false).visible[0].presentation.send,
    "Send now",
  );
});

test("a list that advances before the transcript keeps the claimed message visible", () => {
  const first = queueTimeline([row], [], undefined, true);
  const next = queueTimeline([], [], undefined, true, first.claim);
  assert.deepEqual(next.events, first.events);
  const landed = [{ ...event, at: new Date(1000).toISOString() }];
  assert.deepEqual(
    queueTimeline([], landed, undefined, true, next.claim).events,
    landed,
  );
});

test("consecutive sending copies survive list changes until each user event lands", () => {
  const second = { ...row, id: "second", updatedAt: 2000 };
  const first = queueTimeline([row], [], undefined, true);
  const both = queueTimeline([second], [], undefined, true, first.claim);
  assert.deepEqual(
    both.events.map((e) => e.id),
    ["queue-new", "queue-second"],
  );
  const empty = queueTimeline([], [], undefined, true, both.claim);
  assert.deepEqual(empty.events, both.events);
  const events = [{ ...event, at: new Date(1000).toISOString() }];
  const one = queueTimeline([], events, undefined, true, empty.claim);
  assert.deepEqual(
    one.events.map((e) => e.id),
    ["transcript", "queue-second"],
  );
  events.push({
    ...event,
    id: "next",
    seq: 3,
    at: new Date(2000).toISOString(),
  });
  assert.deepEqual(
    queueTimeline([], events, undefined, true, one.claim).events,
    events,
  );
});

test("the queued picture is one bubble until the attachment event arrives", () => {
  const file = {
    id: "pic",
    name: "one.png",
    kind: "image" as const,
    mime: "image/png",
    size: 8,
  };
  const queued = { ...row, text: "", files: [file] };
  const first = queueTimeline([queued], [], undefined, false);
  assert.deepEqual(first.events, [
    { id: "queue-new", seq: 1, type: "user", text: "", attachments: [file] },
  ]);
  const landed = [
    {
      ...event,
      text: "",
      at: new Date(1001).toISOString(),
      attachments: [file],
    },
  ];
  assert.deepEqual(
    queueTimeline([], landed, undefined, false, first.claim).events,
    landed,
  );
  assert.deepEqual(
    queueTimeline(
      [{ ...queued, state: "failed" }],
      [],
      undefined,
      false,
      first.claim,
    ).events,
    [],
  );
});

test("queued binary files retain their name and public reference", () => {
  const file = {
    name: "one.zip",
    id: "zip",
    kind: "file",
    mime: "application/octet-stream",
    size: 2,
  };
  const view = queueTimeline([{ ...row, files: [file] }], [], undefined, false);
  assert.deepEqual(view.events, [
    {
      id: "queue-new",
      seq: 1,
      type: "user",
      text: "hello",
      attachments: [file],
    },
  ]);
});
