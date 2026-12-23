import { emptySessionUsage } from "./session-usage.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "./transcript-events.js";
import {
  readChatEvent,
  mergeChatEvent,
  chatEvents,
  mergeTranscriptDelta,
} from "./chat-merge.js";

const FORMAT = { unknownCount: 0 };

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

test("a partial assistant stays last through tool updates and yields to the saved answer by text", () => {
  const partial: ChatEvent = {
    type: "assistant",
    seq: 0,
    id: "live",
    text: "Hello   world",
    partial: true,
  };
  const first = page([], false);
  first.events = [
    text(1, "Hello world"),
    { type: "user", id: "u", text: "Again", seq: 2 },
    { ...text(3, "Hello world"), parent: "task" },
  ];
  const pages = mergeChatEvent([first], partial);
  assert.equal(pages[0].events.at(-1)?.id, "live");
  const updated = mergeTranscriptDelta(
    pages,
    delta([{ id: "n", seq: 4, type: "notice", text: "note" }]),
  )!;
  assert.equal(updated[0].events.at(-1)?.id, "live");
  const saved = text(5, "Hello\nworld again");
  const landed = mergeTranscriptDelta(updated, delta([saved]))!;
  assert.deepEqual(
    landed[0].events.slice(-2).map((e) => e.id),
    ["n", saved.id],
  );
  assert.deepEqual(mergeChatEvent(landed, partial), landed);
});

test("a complete chat event replaces the partial item with the same id", () => {
  const answer: ChatEvent = { type: "assistant", seq: 1, id: "a", text: "abc" };
  const pages = mergeChatEvent([page([], false)], { ...answer, partial: true });
  const done = mergeChatEvent(pages, { ...answer, text: "abcd" });
  assert.deepEqual(done[0].events, [{ ...answer, text: "abcd" }]);
});

test("updates and clears address one id while other live messages keep their places", () => {
  const first: ChatEvent = {
    type: "assistant",
    seq: 0,
    id: "one",
    partial: true,
    text: "Hello",
  };
  const second = { ...first, id: "two", text: "Welcome" };
  const pages = mergeChatEvent(
    mergeChatEvent([page([], false)], first),
    second,
  );
  const result = mergeChatEvent(pages, { ...first, text: "Hello again" });
  assert.deepEqual(
    result[0].events.map((e) => e.id),
    ["one", "two"],
  );
  assert.deepEqual(
    mergeChatEvent(result, { ...first, text: "" })[0].events.map((e) => e.id),
    ["two"],
  );
});

test("a completion with no disk sequence keeps the position of its live item", () => {
  const answer: ChatEvent = {
    type: "assistant",
    seq: 0,
    id: "live",
    text: "hello",
  };
  const initial = mergeChatEvent([page([8], true)], {
    ...answer,
    partial: true,
  });
  const done = mergeChatEvent(initial, answer);
  assert.deepEqual(done[0].events, [text(8), { ...answer, seq: 9 }]);
});

const live = (
  id: string,
  body = "Done.",
): Extract<ChatEvent, { type: "assistant" }> => ({
  type: "assistant",
  seq: 0,
  id,
  text: body,
  partial: true,
});

test("a repeated answer ignores earlier saved text and matches a prefix only", () => {
  const first = page([], false);
  first.events = [text(1, "Done.")];
  const pages = mergeChatEvent([first], live("again"));
  assert.equal(pages[0].events.at(-1)?.id, "again");
  const unrelated = mergeTranscriptDelta(
    pages,
    delta([text(2, "Almost Done.")]),
  )!;
  assert.equal(unrelated[0].events.at(-1)?.id, "again");
  const landed = mergeTranscriptDelta(
    unrelated,
    delta([text(3, "Done. More")]),
  )!;
  assert.equal(landed[0].events.at(-1)?.id, "e3");
});

test("a saved event can hand over only one answer even on replay", () => {
  const both = mergeChatEvent(
    mergeChatEvent([page([], false)], live("a")),
    live("b"),
  );
  const saved = delta([text(1, "Done.")]);
  const one = mergeTranscriptDelta(both, saved)!;
  assert.deepEqual(
    one[0].events.map((e) => e.id),
    ["e1", "b"],
  );
  assert.deepEqual(mergeTranscriptDelta(one, saved)![0].events, one[0].events);
  assert.deepEqual(
    mergeTranscriptDelta(one, delta([text(2, "Done.")]))![0].events.map(
      (e) => e.id,
    ),
    ["e1", "e2"],
  );
});

test("a newer user event retires a live or ended answer", () => {
  for (const ended of [false, true]) {
    const before = mergeChatEvent([page([1], false)], { ...live("a"), ended });
    const user: ChatEvent = { type: "user", id: "new", text: "next", seq: 2 };
    assert.deepEqual(mergeTranscriptDelta(before, delta([user]))![0].events, [
      text(1),
      user,
    ]);
  }
});

test("an ended answer stays until the saved text arrives", () => {
  const before = mergeChatEvent([page([], false)], live("ending"));
  const ended = mergeChatEvent(before, { ...live("ending"), ended: true });
  assert.equal(ended[0].events.at(-1)?.id, "ending");
  assert.equal(
    mergeTranscriptDelta(ended, delta([text(1, "Done.")]))![0].events.length,
    1,
  );
  assert.equal(readChatEvent({ ...live("ending"), ended: true })?.ended, true);
});

test("late replay compares timestamps and ignores the truncation marker", () => {
  const first = page([], false);
  first.events = [{ ...text(1, "Done."), at: "2026-01-01T00:00:01Z" }];
  const after = mergeChatEvent([first], {
    ...live("a"),
    at: "2026-01-01T00:00:03.001Z",
  });
  assert.equal(after[0].events.length, 2);
  assert.equal(
    mergeChatEvent([first], {
      ...live("b", "Done.\n[truncated]"),
      at: "2026-01-01T00:00:00Z",
    })[0].events.length,
    1,
  );
});

test("a saved line 53 ms before its hook replaces only the first of two short answers", () => {
  const first = page([], false);
  first.events = [{ ...text(1, "Done."), at: "2026-01-01T21:59:06.943Z" }];
  const once = mergeChatEvent([first], {
    ...live("a"),
    at: "2026-01-01T21:59:06.996Z",
  });
  assert.deepEqual(once[0].events, first.events);
  const twice = mergeChatEvent(once, {
    ...live("b"),
    at: "2026-01-01T21:59:07.120Z",
  });
  assert.deepEqual(
    twice[0].events.map((row) => row.id),
    ["e1", "b"],
  );
  const saved = { ...text(2, "Done."), at: "2026-01-01T21:59:07.100Z" };
  assert.deepEqual(mergeTranscriptDelta(twice, delta([saved]))![0].events, [
    ...first.events,
    saved,
  ]);
});

test("only saved answers get the inclusive two second allowance", () => {
  const first = page([], false);
  first.events = [
    { ...text(1, "Done."), at: "2026-01-01T00:00:01.200Z" },
    {
      type: "user",
      id: "prompt",
      seq: 2,
      text: "again",
      at: "2026-01-01T00:00:01.200Z",
    },
  ];
  const pending = mergeChatEvent([first], {
    ...live("a"),
    at: "2026-01-01T00:00:03.200Z",
  });
  assert.equal(pending[0].events.at(-1)?.id, "a");
  const saved = { ...text(3, "Done."), at: "2026-01-01T00:00:01.200Z" };
  assert.deepEqual(mergeTranscriptDelta(pending, delta([saved]))![0].events, [
    ...first.events,
    saved,
  ]);
});
