import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { TRANSCRIPT_TEXT_MAX } from "../../../../shared/transcript-events.js";
import { DISPATCH_DIR } from "../../../shared/config/index.js";
import {
  codexLogPath,
  codexTurnEnded,
  createCodexLogMapper,
  readCodexUsage,
} from "./codex-log.js";

const at = "2026-01-01T00:00:00Z";
const line = (chat: object) =>
  JSON.stringify({ n: 42, at, event: { type: "chat", id: "a" }, chat });
const first = line({
  op: "new",
  id: "a",
  type: "assistant",
  text: "hi",
  partial: true,
});
const append = line({ op: "append", id: "a", text: "!" });
const replace = line({ op: "set", id: "a", type: "assistant", text: "done" });

void test("only UUIDs name a Codex log", () => {
  const id = "01950c5a-49b8-73d2-8c4d-f7b3b682bffe";
  for (const bad of ["../x", path.resolve(id), "", id + "\0", "thread"])
    assert.equal(codexLogPath(bad), null);
  assert.equal(
    codexLogPath(id),
    path.join(DISPATCH_DIR, "codex-events", id + ".jsonl"),
  );
});

void test("updates reuse the first event and only new ids advance the cursor", () => {
  const mapper = createCodexLogMapper({ cwd: "" });
  for (const bad of ["{", "null", "{}", append, replace])
    assert.deepEqual(mapper.push(bad), []);
  const [event] = mapper.push(first);
  assert.equal(event.seq, 0);
  assert.deepEqual(mapper.push(first), []);
  assert.equal(mapper.push(append)[0], event);
  assert.ok(event.type === "assistant");
  assert.equal(event.text, "hi!");
  assert.equal(mapper.push(replace)[0], event);
  assert.deepEqual(event, {
    id: "a",
    seq: 0,
    at,
    type: "assistant",
    text: "done",
  });
  const resumed = createCodexLogMapper({ cwd: "", from: mapper.state() });
  assert.deepEqual(resumed.push(append), []);
  assert.equal(
    resumed.push(line({ op: "new", id: "b", type: "user", text: "next" }))[0]
      .seq,
    1,
  );
});

void test("new, set and append keep the same text limit", () => {
  const mapper = createCodexLogMapper({ cwd: "" });
  const text = "x".repeat(TRANSCRIPT_TEXT_MAX);
  const [initial] = mapper.push(
    line({ op: "new", id: "b", type: "assistant", text }),
  );
  mapper.push(line({ op: "append", id: "b", text: "!" }));
  assert.ok(initial.type === "assistant");
  assert.equal(initial.text, text + "\n[truncated]");
  for (const op of ["new", "set"]) {
    const [event] = mapper.push(
      line({ op, id: "a", type: "assistant", text: text + "!" }),
    );
    assert.ok(event.type === "assistant");
    assert.equal(event.text, text + "\n[truncated]");
    mapper.push(append);
    assert.equal(event.text, text + "\n[truncated]");
  }
});

void test("usage and turn completion are independent of chat", () => {
  const usage = { model: "m", contextMax: 100, windows: [] };
  assert.deepEqual(readCodexUsage(JSON.stringify({ at, usage })), {
    at,
    ...usage,
  });
  assert.equal(readCodexUsage("{"), null);
  assert.equal(codexTurnEnded(["{", first]), false);
  assert.equal(
    codexTurnEnded([JSON.stringify({ event: { type: "turn.ended" } }), first]),
    true,
  );
});

void test("stored events omit live flags and parent links on new and set", () => {
  const mapper = createCodexLogMapper({ cwd: "" });
  for (const op of ["new", "set"]) {
    const body = { id: "a", type: "assistant", text: op };
    assert.deepEqual(
      mapper.push(
        line({ op, ...body, partial: true, ended: true, parent: "p" }),
      ),
      [{ ...body, at, seq: 0 }],
    );
  }
});

void test("invalid bodies cannot create or replace an event", () => {
  const mapper = createCodexLogMapper({ cwd: "" });
  const [event] = mapper.push(first);
  const before = { ...event };
  for (const body of [
    { type: "other", text: "bad" },
    ...["user", "assistant", "thinking", "error", "notice"].flatMap((type) => [
      { type },
      { type, text: 0 },
    ]),
    { type: "tool" },
    { type: "tool", detail: null },
    { type: "tool", detail: { kind: 3 } },
  ]) {
    assert.deepEqual(mapper.push(line({ op: "new", id: "b", ...body })), []);
    assert.deepEqual(mapper.push(line({ op: "set", id: "a", ...body })), []);
    assert.deepEqual(event, before);
    assert.equal(mapper.state().seq, 1);
  }
});

void test("the mapper forgets the earliest id after 20000 distinct events", () => {
  const mapper = createCodexLogMapper({ cwd: "" });
  mapper.push(first);
  for (let i = 1; i < 20000; i++)
    mapper.push(line({ op: "new", id: String(i), type: "turn" }));
  assert.equal(mapper.push(append).length, 1);
  mapper.push(line({ op: "new", id: "last", type: "turn" }));
  assert.deepEqual(mapper.push(append), []);
  assert.deepEqual(mapper.push(replace), []);
  assert.equal(
    mapper.push(line({ op: "set", id: "1", type: "turn" })).length,
    1,
  );
});

void test("only the latest turn boundary determines completion", () => {
  const start = JSON.stringify({ event: { type: "turn.started" } });
  const end = JSON.stringify({ event: { type: "turn.ended" } });
  assert.equal(codexTurnEnded([end, start, first, "{"]), false);
  assert.equal(codexTurnEnded([start, end, first, "{"]), true);
});

test("only the cancelled turn marks its answer stopped", () => {
  const stopped = new Set<string>();
  const mapper = createCodexLogMapper({
    cwd: "",
    onStoppedAnswer: (id) => stopped.add(id),
  });
  for (const turnId of ["a", "b"])
    mapper.push(
      JSON.stringify({
        turnId,
        chat: { op: "new", id: turnId, type: "assistant", text: "work" },
      }),
    );
  mapper.push(
    JSON.stringify({
      turnId: "b",
      event: { type: "turn.ended", status: "completed" },
    }),
  );
  mapper.push(
    JSON.stringify({
      turnId: "a",
      event: { type: "turn.ended", status: "cancelled", code: "interrupted" },
    }),
  );
  assert.deepEqual([...stopped], ["a"]);
});

test("withdrawn prompts stay hidden during replay", () => {
  const mapper = createCodexLogMapper({
    cwd: "",
    hidden: new Set(["withdrawn"]),
  });
  assert.deepEqual(
    mapper.push(
      line({ op: "new", id: "withdrawn", type: "user", text: "private" }),
    ),
    [],
  );
});

test("only matched upload paths can supply file chips", () => {
  const file = {
    id: "one",
    name: "note",
    kind: "text" as const,
    mime: "text/plain",
    size: 1,
  };
  const mapper = createCodexLogMapper({
    cwd: "",
    matchAttachments: () => ({ text: "", attachments: [file] }),
  });
  assert.deepEqual(
    mapper.push(
      line({
        op: "new",
        type: "user",
        id: "u",
        text: "Attached files: /work/note",
      }),
    ),
    [{ type: "user", id: "u", at, seq: 0, text: "", attachments: [file] }],
  );
});

test("the native turn identifies a user message in paginated history", () => {
  const mapper = createCodexLogMapper({ cwd: "." });
  const [event] = mapper.push(
    JSON.stringify({
      n: 1,
      at,
      turnId: "turn",
      chat: { op: "new", id: "item", type: "user", text: "question" },
    }),
  );
  assert.equal(event.turnId, "turn");
});

void test("a steered user stays ineligible across a transcript checkpoint", () => {
  const user = (id: string, op = "new") =>
    JSON.stringify({
      n: 1,
      at,
      turnId: "shared",
      chat: { op, type: "user", id, text: id },
    });
  const mapper = createCodexLogMapper({ cwd: "" });
  mapper.push(user("first"));
  assert.equal(mapper.push(user("first", "set"))[0].turnId, "shared");
  const resumed = createCodexLogMapper({ cwd: "", from: mapper.state() });
  assert.equal(resumed.push(user("later"))[0].editable, false);
  assert.equal(resumed.push(user("later", "set"))[0].editable, false);
});
