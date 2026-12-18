import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./transcript-events.js";
import {
  subagentElapsedMs,
  subagentGroupElapsedMs,
  subagentState,
  subagentStrip,
  subagentStripFrame,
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

test("the strip restores only top level agents from the newest turn", () => {
  const events = [task("running"), user(), task("running", { parent: "t" })];
  assert.equal(subagentStrip(events, true, 0), null);
  const calls = Array.from({ length: 12 }, () => task("running"));
  const strip = subagentStrip([...events, ...calls], true, 0);
  assert.equal(strip?.label, "12 subagents · 12 working");
  assert.deepEqual(
    strip?.rows.map((row) => row.event),
    calls,
  );
});

test("strip rows keep their identity, move behind running agents and expire separately", () => {
  const a = task("running") as TaskEvent;
  const b = task() as TaskEvent;
  const done = {
    ...a,
    detail: {
      ...a.detail,
      agent: {
        id: "a",
        state: "done" as const,
        endedAt: new Date(10000).toISOString(),
      },
    },
    result: {
      text: "launch",
      isError: false,
      truncated: false,
      at: new Date(0).toISOString(),
    },
  };
  const failed = {
    ...b,
    result: {
      text: "error",
      isError: true,
      truncated: false,
      at: new Date(12000).toISOString(),
    },
  };
  assert.equal(
    subagentStrip([a, b], true, 9000)?.label,
    "2 subagents · 2 working",
  );
  assert.equal(
    subagentStrip([done], true, 11000)?.label,
    "1 subagent · 1 done",
  );
  const mixed = subagentStrip([done, b], true, 11000);
  assert.equal(mixed?.label, "2 subagents · 1 working · 1 done");
  assert.deepEqual(
    mixed?.rows.map((row) => [row.event.id, row.state]),
    [
      [b.id, "running"],
      [a.id, "done"],
    ],
  );
  const events: ChatEvent[] = [
    done,
    failed,
    { id: "end", seq: 99, type: "turn" },
  ];
  assert.equal(
    subagentStrip(events, true, 14999)?.label,
    "2 subagents · 1 done · 1 failed",
  );
  assert.equal(
    subagentStrip(events, true, 15000)?.label,
    "1 subagent · 1 failed",
  );
  assert.equal(subagentStrip(events, true, 17000), null);
});

test("a dead session uses first observed failure when the only result was a launch", () => {
  const call = task("running", {
    result: {
      text: "launch",
      isError: false,
      truncated: false,
      at: new Date(0).toISOString(),
    },
  });
  const observed = new Map([[call.id, 10000]]);
  assert.equal(
    subagentStrip([call], false, 14999, observed)?.rows[0]?.state,
    "failed",
  );
  assert.equal(subagentStrip([call], false, 15000, observed), null);
});

test("a transcript reload restores two running agents and a recent result", () => {
  const a = task("running");
  const b = task("running");
  const done = task(undefined, {
    result: {
      text: "Checked",
      isError: false,
      truncated: false,
      at: new Date(9000).toISOString(),
    },
  });
  const strip = subagentStrip([user(), a, done, b], true, 10000);
  assert.equal(strip?.label, "3 subagents · 2 working · 1 done");
  assert.deepEqual(
    strip?.rows.map(({ event, state }) => [event.id, state]),
    [
      [a.id, "running"],
      [b.id, "running"],
      [done.id, "done"],
    ],
  );
});

test("the strip includes all recent results when the last subagent ends", () => {
  const events = [task("done"), task("failed"), task("done")];
  assert.equal(
    subagentStrip(events, true, 10000)?.label,
    "3 subagents · 2 done · 1 failed",
  );
});

test("a collapsed running strip pauses its clock until opened or waiting for expiry", () => {
  const call = task();
  const closed = subagentStripFrame([call], true, 1000, false);
  assert.equal(closed.clock.active, false);
  const opened = subagentStripFrame([call], true, 1000, true, closed.clock);
  assert.equal(opened.clock.active, true);
  const collapsed = subagentStripFrame([call], true, 2000, false, opened.clock);
  assert.equal(collapsed.clock.active, false);
  const done = task("done", {
    result: {
      text: "OK",
      isError: false,
      truncated: false,
      at: new Date(3000).toISOString(),
    },
  });
  const ending = subagentStripFrame(
    [call, done],
    true,
    3000,
    false,
    collapsed.clock,
  );
  assert.equal(ending.clock.active, true);
  const expired = subagentStripFrame(
    [call, done],
    true,
    8000,
    false,
    ending.clock,
  );
  assert.equal(expired.clock.active, false);
  assert.equal(expired.strip?.running, 1);
});

test("a dead reload hides an unfinished call but a live session dying starts a fresh grace window", () => {
  const call = task();
  assert.equal(subagentStrip([call], false, 1000), null);
  const running = subagentStripFrame([call], true, 1000, false);
  const waking = subagentStripFrame([call], false, 1000, false, running.clock);
  assert.equal(waking.clock.active, true);
  const failed = subagentStripFrame([call], false, 20000, false, waking.clock);
  assert.equal(failed.strip?.rows[0]?.state, "failed");
  assert.ok(
    subagentStripFrame([call], false, 24999, false, failed.clock).strip,
  );
  const expired = subagentStripFrame([call], false, 25000, false, failed.clock);
  assert.equal(expired.strip, null);
  assert.equal(expired.clock.active, false);
});

test("a restarted call forgets its first failure and gets five seconds after its second", () => {
  const call = task("running");
  const first = subagentStripFrame([call], true, 1000, true);
  const failed = subagentStripFrame([call], false, 2000, true, first.clock);
  assert.equal(failed.clock.observed.get(call.id), 2000);
  const restarted = subagentStripFrame([call], true, 4000, true, failed.clock);
  assert.equal(restarted.clock.observed.has(call.id), false);
  const second = subagentStripFrame([call], false, 6000, true, restarted.clock);
  assert.equal(second.clock.observed.get(call.id), 6000);
  assert.equal(
    subagentStripFrame([call], false, 10999, true, second.clock).strip?.rows[0]
      ?.state,
    "failed",
  );
  assert.equal(
    subagentStripFrame([call], false, 11000, true, second.clock).strip,
    null,
  );
});
