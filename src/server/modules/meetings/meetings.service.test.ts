import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Item } from "../../../shared/types.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { createMeetingItems } = await import("./meetings.service.js");
const { localDate, meetingId } = await import("./utils/index.js");

const calls: { source: string; items: readonly Item[]; kind: string }[] = [];
setBoardRepository(
  fakeBoardRepository({
    upsertItems: (source, items, opts) => {
      calls.push({ source, items, kind: opts.kind });
      return Promise.resolve({ inserted: 1, updated: 1, resolved: 0 });
    },
  }),
);
after(() => env.cleanup());

const drafts = [
  { key: "send-deck", title: "Send the deck", description: "Ann asked." },
  { key: "book-room", title: "Book the room", description: "For Friday." },
];

test("createMeetingItems appends paste items and returns the store counts", async () => {
  calls.length = 0;
  const { items, counts } = await createMeetingItems("Weekly", "notes", drafts);
  assert.deepEqual(counts, { inserted: 1, updated: 1, resolved: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, "meeting");
  assert.equal(calls[0].kind, "append");
  assert.equal(calls[0].items, items);
  const id = meetingId("paste", localDate(new Date()), "Weekly");
  assert.deepEqual(
    items.map((i) => i.id),
    [`meeting:${id}:send-deck`, `meeting:${id}:book-room`],
  );
  assert.equal(items[0].meta?.transcript, "paste");
});

test("createMeetingItems leaves out the transcript flag when no notes come", async () => {
  calls.length = 0;
  const { items } = await createMeetingItems("Weekly", undefined, drafts);
  assert.equal(items[0].meta?.transcript, undefined);
});

test("createMeetingItems rejects when the store write fails", async () => {
  setBoardRepository(
    fakeBoardRepository({
      upsertItems: () => Promise.reject(new Error("disk full")),
    }),
  );
  await assert.rejects(
    createMeetingItems("Weekly", undefined, drafts),
    /disk full/,
  );
});
