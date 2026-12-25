import assert from "node:assert/strict";
import test from "node:test";
import type {
  ChatEvent,
  ChatEventBody,
  ToolDetail,
} from "../../../../shared/transcript-events.js";
import { historyItems } from "./history-items.js";

function tool(detail: ToolDetail, isError = false): ChatEventBody {
  return {
    type: "tool",
    name: "Action",
    summary: "private",
    detail,
    result: { text: "private", isError, truncated: false },
  };
}
function events(...bodies: ChatEventBody[]): ChatEvent[] {
  return bodies.map((body, seq) => ({ ...body, id: String(seq), seq }));
}
test("keeps partial answers, failures, stops and only portable activity", () => {
  const rows = events(
    { type: "user", text: "ask" },
    { type: "assistant", text: "partial", partial: true },
    { type: "notice", text: "Stopped by you" },
    { type: "assistant", text: "attempt" },
    { type: "error", text: "failed turn" },
    { type: "thinking", text: "private" },
    { type: "notice", text: "private" },
    tool({ kind: "plan", plan: "obsolete" }),
    tool({ kind: "bash", command: "build" }),
    tool({ kind: "bash", command: "check" }, true),
    tool({
      kind: "edit",
      path: "src/a",
      added: 3,
      removed: 2,
      hunks: [{ oldStart: 1, newStart: 1, lines: ["private"] }],
      truncated: false,
    }),
    tool({ kind: "task", description: "private", prompt: "private" }),
    tool({ kind: "other", input: "private" }),
    tool({ kind: "search", pattern: "matches", path: "src/b" }),
    tool({ kind: "fetch", target: "target" }),
    tool({ kind: "plan", plan: "latest" }),
    { type: "user", text: "private" },
  );
  rows[rows.length - 1].parent = "child";
  const result = historyItems([{ nativeId: "a", events: rows }], "b", null);
  const body = result.items.map((item) => item.text).join("\n");
  for (const word of [
    "ask",
    "partial",
    "Stopped by you",
    "attempt",
    "failed turn",
    "build",
    "ok",
    "check",
    "failed",
    "src/a",
    "+3",
    "-2",
    "Action",
    "matches",
    "src/b",
    "target",
    "latest",
  ])
    assert.ok(body.includes(word), word);
  assert.doesNotMatch(body, /private/);
});
test("a clear invalidates an older cursor and a delta skips the target's own history", () => {
  const logs = [
    {
      nativeId: "a",
      events: events(
        { type: "user", text: "old" },
        { type: "context_cleared" },
        { type: "user", text: "new" },
      ),
    },
    { nativeId: "b", events: events({ type: "assistant", text: "own" }) },
    { nativeId: "c", events: events({ type: "assistant", text: "recent" }) },
  ];
  const full = historyItems(logs, "b", { a: "0" });
  assert.equal(full.strategy, "full");
  assert.deepEqual(
    full.items.map((i) => i.text),
    ["new", "recent"],
  );
  const delta = historyItems(logs, "b", { a: "2" });
  assert.equal(delta.strategy, "delta");
  assert.deepEqual(
    delta.items.map((i) => i.text),
    ["recent"],
  );
  assert.deepEqual(delta.end, { a: "2", b: "0", c: "0" });
});

test("late rows on an earlier native id cannot displace another source's cursor", () => {
  const logs = [
    {
      nativeId: "a",
      events: events(
        { type: "user", text: "old" },
        { type: "user", text: "late" },
      ),
    },
    {
      nativeId: "c",
      events: events(
        { type: "assistant", text: "seen" },
        { type: "assistant", text: "new" },
      ),
    },
  ];
  const delta = historyItems(logs, "b", { a: "0", c: "0" });
  assert.deepEqual(
    delta.items.map((i) => i.text),
    ["late", "new"],
  );
  assert.deepEqual(delta.end, { a: "1", c: "1" });
});

test("missing cursor on one source restores full history across sources", () => {
  const logs = [
    { nativeId: "a", events: events({ type: "assistant", text: "prior" }) },
    { nativeId: "c", events: events({ type: "user", text: "replaced" }) },
  ];
  const result = historyItems(logs, "b", { a: "0", c: "missing" });
  assert.equal(result.strategy, "full");
  assert.deepEqual(
    result.items.map((item) => item.text),
    ["prior", "replaced"],
  );
});

test("sequence-derived ids never replace a stable cursor or match an older one", () => {
  const rows = [
    "stable",
    "unknown:1",
    "entry:2",
    "entry:3:0",
    "entry:4:1:2",
  ].map((id, seq) => ({ id, seq, type: "assistant" as const, text: "row" }));
  const logs = [{ nativeId: "a", events: rows }];
  assert.deepEqual(historyItems(logs, "b", null).end, { a: "stable" });
  assert.equal(historyItems(logs, "b", { a: "unknown:1" }).strategy, "full");
});
test("unanchored source requests full history on the next delivery", () => {
  const logs = [
    {
      nativeId: "a",
      events: [{ id: "entry:0:0", seq: 0, type: "user" as const, text: "new" }],
    },
  ];
  const first = historyItems(logs, "b", null);
  const next = historyItems(logs, "b", first.end);
  assert.equal(next.strategy, "full");
  assert.deepEqual(next.items, first.items);
});
