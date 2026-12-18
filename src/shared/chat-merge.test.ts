import { emptySessionUsage } from "./session-usage.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "./transcript-events.js";
import { chatEvents, mergeTranscriptDelta } from "./chat-merge.js";

const FORMAT = { unknownCount: 0, versions: [], testedVersion: "2.1.352" };

function text(seq: number, body = `m${seq}`): ChatEvent {
  return { id: `e${seq}`, seq, type: "assistant", text: body };
}

function page(seqs: number[], hasOlder: boolean, rev = 5): TranscriptPage {
  return {
    found: true,
    sessionId: "s",
    generation: "g1",
    rev,
    events: seqs.map((s) => text(s)),
    hasOlder,
    format: FORMAT,
  };
}

function delta(
  events: ChatEvent[],
  rev = 9,
  generation = "g1",
): TranscriptDelta {
  return {
    generation,
    rev,
    events,
    format: { ...FORMAT, unknownCount: 1 },
  };
}

test("a new event is appended to the newest page and takes the delta rev and format", () => {
  const merged = mergeTranscriptDelta([page([3, 4], true)], delta([text(5)]));
  assert.deepEqual(
    merged?.[0].events.map((e) => e.seq),
    [3, 4, 5],
  );
  assert.equal(merged?.[0].rev, 9);
  assert.equal(merged?.[0].format.unknownCount, 1);
});

test("a known id is replaced in place in whichever page holds it", () => {
  const pages = [page([3, 4], true), page([1, 2], false)];
  const merged = mergeTranscriptDelta(pages, delta([text(1, "changed")]));
  assert.deepEqual(merged?.[1].events[0], text(1, "changed"));
  assert.equal(merged?.[0].events.length, 2);
  assert.equal(
    pages[1].events[0].type === "assistant" && pages[1].events[0].text,
    "m1",
  );
});

test("an unknown event older than the loaded window is ignored while older pages exist", () => {
  const merged = mergeTranscriptDelta([page([10, 11], true)], delta([text(2)]));
  assert.deepEqual(
    merged?.[0].events.map((e) => e.seq),
    [10, 11],
  );
});

test("the whole transcript loaded keeps an older unknown event, in seq order", () => {
  const merged = mergeTranscriptDelta(
    [page([10, 11], false)],
    delta([text(12), text(2)]),
  );
  assert.deepEqual(
    merged?.[0].events.map((e) => e.seq),
    [2, 10, 11, 12],
  );
});

test("an empty window accepts every event and turns found on", () => {
  const empty = { ...page([], false), found: false };
  const merged = mergeTranscriptDelta([empty], delta([text(1)]));
  assert.equal(merged?.[0].found, true);
  assert.equal(merged?.[0].events.length, 1);
});

test("a delta of another generation asks for a refetch", () => {
  assert.equal(
    mergeTranscriptDelta([page([1], false)], delta([text(2)], 9, "g2")),
    null,
  );
  assert.equal(mergeTranscriptDelta([], delta([text(2)])), null);
});

test("chatEvents lists the pages oldest first", () => {
  assert.deepEqual(
    chatEvents([page([3, 4], true), page([1, 2], false)]).map((e) => e.seq),
    [1, 2, 3, 4],
  );
});

test("usage replaces the head snapshot and survives an event only delta", () => {
  const usage = { ...emptySessionUsage(), model: "x" };
  const merged = mergeTranscriptDelta(
    [{ ...page([], false), usage: emptySessionUsage() }],
    { ...delta([]), usage },
  );
  assert.ok(merged);
  assert.deepEqual(merged[0].usage, usage);
  assert.deepEqual(mergeTranscriptDelta(merged, delta([]))?.[0].usage, usage);
});
