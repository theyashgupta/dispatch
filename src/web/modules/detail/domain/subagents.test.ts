import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import {
  subagentElapsedMs,
  subagentGroupElapsedMs,
  subagentState,
  subagentStatusLine,
  subagentSummary,
  type TaskEvent,
} from "./subagents.js";

let seq = 0;
const task = (
  state?: "running" | "done" | "failed",
  extra: Partial<ChatEvent> = {},
): ChatEvent =>
  ({
    id: `t${++seq}`,
    seq,
    type: "tool",
    name: "Agent",
    summary: "Agent",
    detail: {
      kind: "task",
      description: "d",
      prompt: "p",
      ...(state ? { agent: { id: `a${seq}`, state } } : {}),
    },
    ...extra,
  }) as ChatEvent;
const user = (): ChatEvent => ({
  id: `u${++seq}`,
  seq,
  type: "user",
  text: "hi",
});

test("subagentSummary counts the newest turn and shows only while one works", () => {
  const events = [
    task("running"),
    user(),
    task("running"),
    task("running"),
    task("done"),
  ];
  assert.equal(subagentSummary(events, true)?.label, "3 subagents, 2 working");
  assert.equal(
    subagentSummary([user(), task("running")], true)?.label,
    "1 subagent working",
  );
  assert.equal(subagentSummary([user(), task("done")], true), null);
});

test("subagentSummary ignores a subagent's own nested calls", () => {
  const nested = task("running", { parent: "t1" });
  assert.equal(subagentSummary([user(), nested], true), null);
});

test("subagentState falls back to the result and fails a run the session can no longer finish", () => {
  const pending = task() as Extract<ChatEvent, { type: "tool" }> & {
    detail: { kind: "task" };
  };
  assert.equal(subagentState(pending, true), "running");
  assert.equal(subagentState(pending, false), "failed");
  const failed = {
    ...pending,
    result: { text: "x", isError: true, truncated: false },
  };
  assert.equal(subagentState(failed, true), "failed");
});

test("subagentElapsedMs runs to now while running and prefers endedAt over the launch result", () => {
  const base = Date.parse("2026-12-09T10:00:00Z");
  const running = task("running", { at: "2026-12-09T10:00:00Z" }) as TaskEvent;
  assert.equal(subagentElapsedMs(running, "running", base + 5000), 5000);
  const background = {
    ...running,
    detail: {
      ...running.detail,
      agent: {
        id: "a",
        state: "done" as const,
        endedAt: "2026-12-09T10:01:00Z",
      },
    },
    result: {
      text: "launched",
      isError: false,
      truncated: false,
      at: "2026-12-09T10:00:01Z",
    },
  } as TaskEvent;
  assert.equal(subagentElapsedMs(background, "done", 0), 60_000);
  const foreground = {
    ...running,
    result: { ...background.result!, at: "2026-12-09T10:00:30Z" },
  } as TaskEvent;
  assert.equal(subagentElapsedMs(foreground, "done", 0), 30_000);
  assert.equal(
    subagentElapsedMs({ ...running, at: undefined }, "running", base),
    null,
  );
  assert.equal(subagentElapsedMs(running, "failed", base), null);
});

test("subagentGroupElapsedMs spans the first start to the last end", () => {
  const now = Date.parse("2026-12-09T10:00:20Z");
  const a = task("done", { at: "2026-12-09T10:00:00Z" }) as TaskEvent;
  const b = task("running", { at: "2026-12-09T10:00:05Z" }) as TaskEvent;
  const done = {
    ...a,
    result: {
      text: "",
      isError: false,
      truncated: false,
      at: "2026-12-09T10:00:10Z",
    },
  } as TaskEvent;
  assert.equal(
    subagentGroupElapsedMs(
      [
        { event: done, state: "done" },
        { event: b, state: "running" },
      ],
      now,
    ),
    20_000,
  );
  assert.equal(
    subagentGroupElapsedMs([{ event: a, state: "done" }], now),
    null,
  );
});

test("subagentStatusLine counts working, done and failed in that order", () => {
  assert.equal(
    subagentStatusLine(["done", "running", "failed", "running"]),
    "2 working · 1 done · 1 failed",
  );
  assert.equal(subagentStatusLine(["done"]), "1 done");
});
