import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent, ToolDetail, ToolResult } from "./transcript-events.js";
import {
  groupChatEvents,
  deriveTurnFolds,
  openGroupIds,
  pendingToolLabel,
  hideNoReplyTurns,
  summarizeWorkGroup,
  toolRowLabel,
  withPendingSend,
  type WorkChatEvent,
} from "./chat-groups.js";

let seq = 0;

function tool(
  id: string,
  detail: ToolDetail,
  result: ToolResult | null = { text: "", isError: false, truncated: false },
): ChatEvent {
  return {
    id,
    seq: seq++,
    type: "tool",
    name: detail.kind,
    summary: id,
    detail,
    ...(result === null ? {} : { result }),
  };
}

const bash = (id: string, result?: ToolResult) =>
  tool(id, { kind: "bash", command: "ls" }, result);
const read = (id: string, path = `/${id}`) => tool(id, { kind: "read", path });
const edit = (id: string, path: string) =>
  tool(id, {
    kind: "edit",
    path,
    added: 1,
    removed: 0,
    hunks: [],
    truncated: false,
  });
const thinking = (id: string): ChatEvent => ({
  id,
  seq: seq++,
  type: "thinking",
  text: "hmm",
});
const user = (id: string): ChatEvent => ({
  id,
  seq: seq++,
  type: "user",
  text: "hi",
});

test("a run of tools and thinking folds into one group, other events stay rows", () => {
  const items = groupChatEvents(
    [user("u1"), thinking("t1"), bash("b1"), read("r1"), user("u2")],
    true,
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.ids]),
    [
      ["event", ["u1"]],
      ["group", ["t1", "b1", "r1"]],
      ["event", ["u2"]],
    ],
  );
  assert.equal(items[1]?.id, "t1");
});

test("a run of one is a plain row", () => {
  const items = groupChatEvents([user("u1"), bash("b1"), user("u2")], true);
  assert.deepEqual(
    items.map((item) => item.kind),
    ["event", "event", "event"],
  );
});

test("question, plan and todos tools break the run and show alone", () => {
  const items = groupChatEvents(
    [
      bash("b1"),
      bash("b2"),
      tool("q1", { kind: "question", questions: [] }),
      bash("b3"),
      tool("p1", { kind: "plan", plan: "x" }),
      bash("b4"),
      bash("b5"),
      tool("d1", { kind: "todos", todos: [] }),
    ],
    true,
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.ids]),
    [
      ["group", ["b1", "b2"]],
      ["event", ["q1"]],
      ["event", ["b3"]],
      ["event", ["p1"]],
      ["group", ["b4", "b5"]],
      ["event", ["d1"]],
    ],
  );
});

test("a group is running when a tool has no result and counts failed tools", () => {
  const failed = { text: "boom", isError: true, truncated: false };
  const [group] = groupChatEvents(
    [
      bash("b1", failed),
      bash("b2", failed),
      tool("b3", { kind: "bash", command: "sleep" }, null),
    ],
    true,
  );
  assert.equal(group?.kind, "group");
  if (group?.kind !== "group") return;
  assert.deepEqual(group.runningIds, ["b3"]);
  assert.equal(group.failedCount, 2);
  const [done] = groupChatEvents([bash("b4"), bash("b5")], true);
  assert.deepEqual(done?.kind === "group" && done.runningIds, []);
});

test("a tool with no result stops running once a later event arrives", () => {
  const user: ChatEvent = { id: "u1", seq: seq++, type: "user", text: "hi" };
  const pending = () => tool("p", { kind: "bash", command: "sleep" }, null);
  const [lone, after] = groupChatEvents([pending(), user], true);
  assert.equal(lone?.kind === "event" && lone.running, false);
  assert.equal(after?.kind === "event" && after.running, false);
  const [group] = groupChatEvents([bash("b6"), pending(), user], true);
  assert.deepEqual(group?.kind === "group" && group.runningIds, []);
  const [last] = groupChatEvents([user, pending()], true).slice(-1);
  assert.equal(last?.kind === "event" && last.running, true);
});

test("the summary names the two top actions and folds the rest", () => {
  const work = (events: ChatEvent[]) => events as WorkChatEvent[];
  assert.equal(
    summarizeWorkGroup(work([bash("b1"), bash("b2"), bash("b3")])),
    "Ran 3 commands",
  );
  assert.equal(
    summarizeWorkGroup(
      work([read("r1"), bash("b1"), edit("e1", "/a"), edit("e2", "/a")]),
    ),
    "Ran 1 command, edited 1 file, 1 other action",
  );
  assert.equal(
    summarizeWorkGroup(
      work([
        read("r1", "/a"),
        read("r2", "/a"),
        read("r3", "/b"),
        tool("s1", { kind: "search", pattern: "x" }),
        tool("f1", { kind: "fetch", target: "https://example.test" }),
        tool("o1", { kind: "other", input: "" }),
      ]),
    ),
    "Read 2 files, searched 1 time, 2 other actions",
  );
  assert.equal(
    summarizeWorkGroup(
      work([
        tool("k1", { kind: "task", description: "d", prompt: "p" }),
        tool("k2", { kind: "task", description: "d", prompt: "p" }),
        thinking("t1"),
      ]),
    ),
    "Ran 2 agents",
  );
  assert.equal(
    summarizeWorkGroup(
      work([
        tool("f1", { kind: "fetch", target: "a" }),
        tool("o1", { kind: "other", input: "" }),
      ]),
    ),
    "Fetched 1 page, used 1 tool",
  );
  assert.equal(summarizeWorkGroup(work([thinking("t1")])), "Thought");
  assert.equal(
    summarizeWorkGroup(work([thinking("t1"), thinking("t2")])),
    "Thought 2 times",
  );
});

test("toolRowLabel drops the edit counts the row shows as a stat", () => {
  const editEvent = {
    ...edit("e9", "src/a.ts"),
    summary: "Edit src/a.ts +1 -0",
  } as Extract<ChatEvent, { type: "tool" }>;
  assert.equal(toolRowLabel(editEvent), "Edit src/a.ts");
  const bashEvent = { ...bash("b9"), summary: "" } as Extract<
    ChatEvent,
    { type: "tool" }
  >;
  assert.equal(toolRowLabel(bashEvent), "bash");
});

test("a finished session shows no tool as running", () => {
  const pending = tool("p2", { kind: "bash", command: "sleep" }, null);
  const [lone] = groupChatEvents([pending], false);
  assert.equal(lone?.kind === "event" && lone.running, false);
  const [group] = groupChatEvents([bash("b7"), pending], false);
  assert.deepEqual(group?.kind === "group" && group.runningIds, []);
});

const agent = (
  id: string,
  state?: "running" | "done" | "failed",
  extra: { at?: string } = {},
): ChatEvent => ({
  ...tool(id, {
    kind: "task",
    description: `do ${id}`,
    prompt: "p",
    ...(state ? { agent: { id: `a-${id}`, state } } : {}),
  }),
  ...extra,
});
const step = (id: string, parent: string, result?: ToolResult | null) => ({
  ...tool(id, { kind: "bash", command: "ls" }, result),
  parent,
});

test("subagent steps leave the top level flow and attach to their call", () => {
  const items = groupChatEvents(
    [
      user("u1"),
      bash("b1"),
      agent("k1", "done"),
      step("k1:s1", "k1"),
      step("k1:s2", "k1"),
      bash("b2"),
      user("u2"),
    ],
    true,
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.ids]),
    [
      ["event", ["u1"]],
      ["event", ["b1"]],
      ["subagents", ["k1", "k1:s1", "k1:s2"]],
      ["event", ["b2"]],
      ["event", ["u2"]],
    ],
  );
  const sub = items[2];
  assert.equal(sub?.kind, "subagents");
  if (sub?.kind !== "subagents") return;
  assert.deepEqual(
    sub.calls[0]?.steps.map((s) => [s.kind, s.ids]),
    [["group", ["k1:s1", "k1:s2"]]],
  );
});

test("consecutive subagent calls form one item, each with its own steps", () => {
  const items = groupChatEvents(
    [
      agent("k1", "running"),
      agent("k2", "done"),
      step("k2:s1", "k2"),
      step("k1:s1", "k1", null),
    ],
    true,
  );
  assert.equal(items.length, 1);
  const [sub] = items;
  if (sub?.kind !== "subagents") return assert.fail("not a subagents item");
  assert.deepEqual(
    sub.calls.map((c) => [c.event.id, c.steps.map((s) => s.id)]),
    [
      ["k1", ["k1:s1"]],
      ["k2", ["k2:s1"]],
    ],
  );
  const [running] = sub.calls[0]?.steps ?? [];
  assert.equal(running?.kind === "event" && running.running, true);
});

test("a step of a finished subagent is not running, and orphans stay hidden", () => {
  const items = groupChatEvents(
    [agent("k1", "done"), step("k1:s1", "k1", null), step("x:s1", "x")],
    true,
  );
  assert.deepEqual(
    items.map((item) => item.ids),
    [["k1", "k1:s1"]],
  );
  const [sub] = items;
  if (sub?.kind !== "subagents") return assert.fail("not a subagents item");
  const [lone] = sub.calls[0]?.steps ?? [];
  assert.equal(lone?.kind === "event" && lone.running, false);
});

test("a subagent's own Task call stays a work step, and answered tools stay in their run", () => {
  const nested = {
    ...tool("k1:t1", { kind: "task", description: "d", prompt: "p" }),
    parent: "k1",
  };
  const items = groupChatEvents(
    [
      agent("k1", "done"),
      nested,
      bash("b1", {
        text: "",
        isError: false,
        truncated: false,
        decision: "allow_once",
      }),
      bash("b2"),
      tool("q1", { kind: "question", questions: [] }),
    ],
    true,
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.ids]),
    [
      ["subagents", ["k1", "k1:t1"]],
      ["group", ["b1", "b2"]],
      ["event", ["q1"]],
    ],
  );
});

void test("a No response requested turn hides with the thinking and empty text right before it", () => {
  const at = (id: string, body: Record<string, unknown>) =>
    ({ id, seq: seq++, ...body }) as ChatEvent;
  const events = [
    at("n1", { type: "notice", text: 'Agent "A" finished' }),
    at("t1", { type: "thinking", text: "", durationMs: 1000 }),
    at("x1", { type: "error", text: "No response requested." }),
    at("f1", { type: "turn", durationMs: 1200 }),
    at("n2", { type: "notice", text: 'Agent "B" finished' }),
    at("t2", { type: "thinking", text: "Nothing to do.", durationMs: 1000 }),
    at("e2", { type: "assistant", text: "" }),
    at("x2", { type: "assistant", text: "No response requested." }),
    at("b3", { ...bash("b3") }),
    at("t3", { type: "thinking", text: "plan", durationMs: 1000 }),
    at("a3", { type: "assistant", text: "Done. No response requested." }),
  ];
  assert.deepEqual(
    hideNoReplyTurns(events).map((e) => e.id),
    ["n1", "f1", "n2", "b3", "t3", "a3"],
  );
  const plain = events.slice(-3);
  assert.equal(hideNoReplyTurns(plain), plain);
});

test("withPendingSend shows the sent text until the transcript carries it after the send", () => {
  const before: ChatEvent[] = [
    { id: "u1", seq: 4, type: "user", text: "Run the tests." },
    { id: "a1", seq: 5, type: "assistant", text: "Done." },
  ];
  assert.equal(withPendingSend(before, null), before);
  const shown = withPendingSend(before, { text: "Run the tests.", after: 5 });
  assert.deepEqual(shown.at(-1), {
    id: "pending-send",
    seq: 6,
    type: "user",
    text: "Run the tests.",
  });
  assert.deepEqual(
    withPendingSend([], { text: "Hi", after: 0 }).map((e) => e.id),
    ["pending-send"],
  );
  const landed: ChatEvent[] = [
    ...before,
    { id: "u2", seq: 6, type: "user", text: "Run the tests.\n" },
  ];
  assert.equal(
    withPendingSend(landed, { text: "Run the tests.", after: 5 }),
    landed,
  );
});

test("a live trailing group with a running tool reads Running and the tool, a finished group keeps its summary", () => {
  const running = {
    ...tool("r9", { kind: "bash", command: "npm run build" }, null),
    name: "Bash",
    summary: "npm run build",
  } as ChatEvent;
  const [live] = groupChatEvents([bash("b7"), running], true);
  assert.equal(live?.kind === "group" && live.summary, "Running npm run build");
  const [done] = groupChatEvents([bash("b8"), bash("b9")], true);
  assert.equal(done?.kind === "group" && done.summary, "Ran 2 commands");
});

test("manual choices follow any member when the group grows on either side", () => {
  const items = groupChatEvents([bash("a"), bash("b"), bash("c")], true);
  assert.equal(openGroupIds(items, true, new Map([["b", false]])).size, 0);
  assert.ok(openGroupIds(items, false, new Map([["b", true]])).has("b"));
  assert.ok(openGroupIds(items, true, new Map()).has("a"));
});

test("only running subagents open their latest step group", () => {
  const items = groupChatEvents(
    [
      agent("k", "running"),
      step("s1", "k"),
      step("s2", "k"),
      agent("d", "done"),
      step("s3", "d"),
      step("s4", "d"),
    ],
    true,
  );
  const open = openGroupIds(items, true, new Map());
  assert.ok(open.has("s1"));
  assert.ok(!open.has("s3"));
  assert.equal(openGroupIds(items, true, new Map([["s2", false]])).size, 0);
});

test("a running subagent follows its own steps while the parent continues", () => {
  const items = groupChatEvents(
    [
      agent("k", "running"),
      step("s1", "k"),
      step("s2", "k", null),
      bash("a"),
      bash("b"),
    ],
    true,
  );
  const open = openGroupIds(items, true, new Map());
  assert.ok(open.has("s1"));
  assert.ok(open.has("a"));
});

test("a background agent keeps its running tool and open group while the main turn is idle", () => {
  const events = [
    agent("k", "running"),
    step("s1", "k"),
    step("s2", "k", null),
    bash("a"),
    tool("b", { kind: "bash", command: "ls" }, null),
  ];
  for (const live of [true, false]) {
    const items = groupChatEvents(events, false, live);
    const [agents, main] = items;
    assert.equal(agents.kind, "subagents");
    assert.equal(main.kind, "group");
    const group = agents.calls[0].steps[0];
    assert.equal(group.kind, "group");
    assert.deepEqual(group.runningIds, live ? ["s2"] : []);
    assert.deepEqual(main.runningIds, []);
    assert.deepEqual(
      [...openGroupIds(items, false, new Map(), live)],
      live ? ["s1"] : [],
    );
    assert.equal(
      openGroupIds(items, false, new Map([["s2", false]]), live).size,
      0,
    );
  }
});

test("running summaries use the input and keep the tool name on other actions", () => {
  for (const [detail, expected] of [
    [{ kind: "read", path: "a.ts" }, "Reading a.ts"],
    [
      {
        kind: "edit",
        path: "b.ts",
        added: 1,
        removed: 0,
        hunks: [],
        truncated: false,
      },
      "Editing b.ts",
    ],
    [
      { kind: "bash", command: "x".repeat(170) + "\nmore" },
      "Running " + "x".repeat(160) + "…",
    ],
    [{ kind: "bash", command: "npm test\nsecond" }, "Running npm test…"],
    [{ kind: "other", input: "" }, "Running other task"],
  ] as const) {
    const [group] = groupChatEvents(
      [thinking("t"), tool("task", detail as ToolDetail, null)],
      true,
    );
    assert.equal(group.kind, "group");
    assert.equal(group.summary, expected);
  }
});

test("parallel tools show the newest pending tool even with stale activity", () => {
  const events = [
    tool("a", { kind: "read", path: "old" }, null),
    tool("b", { kind: "bash", command: "" }, null),
    read("finished"),
  ];
  const [group] = groupChatEvents(events, true);
  assert.ok(group?.kind === "group");
  assert.equal(group.summary, "Running command");
  assert.equal(pendingToolLabel(events, "Reading old"), group.summary);
});

test("attachment-only optimistic messages retire at the matching event even at sequence zero", () => {
  const file = {
    id: "pending-0",
    name: "one",
    kind: "text" as const,
    mime: "text/plain",
    size: 1,
  };
  const pending = { text: "", after: -1, attachments: [file] };
  const [event] = withPendingSend([], pending);
  assert.deepEqual(event.type === "user" && event.attachments, [file]);
  const landed: ChatEvent[] = [
    {
      id: "first",
      seq: 0,
      type: "user",
      text: "",
      attachments: [{ ...file, id: "saved" }],
    },
  ];
  assert.equal(withPendingSend(landed, pending), landed);
  assert.deepEqual(withPendingSend([], null), []);
});

test("a finished turn folds failed tools and retains the reply, requests and turn error", () => {
  const events: ChatEvent[] = [
    { ...user("start"), at: "2025-01-01T10:00:00Z" },
    { type: "assistant", id: "progress", seq: seq++, text: "Checking" },
    read("ok"),
    bash("failed", { text: "Error", isError: true, truncated: false }),
    tool("question", { kind: "question", questions: [] }),
    tool("plan", { kind: "plan", plan: "Review" }),
    tool("todos", { kind: "todos", todos: [] }),
    { type: "error", id: "error", seq: seq++, text: "Try again" },
    {
      type: "assistant",
      id: "reply",
      seq: seq++,
      text: "Done",
      at: "2025-01-01T10:01:03Z",
    },
  ];
  const fold = deriveTurnFolds(events, false, true).get("start");
  assert.equal(fold?.label, "Worked for 1m 3s");
  assert.deepEqual(fold?.hidden, ["progress", "ok", "failed"]);
});

test("finished subagents fold with failed steps while running agents and requests stay visible", () => {
  const events: ChatEvent[] = [
    user("start"),
    agent("done", "done"),
    step("bad", "done", { text: "Error", isError: true, truncated: false }),
    agent("failed", "failed"),
    agent("busy", "running"),
    agent("asking", "done"),
    { ...tool("ask", { kind: "question", questions: [] }), parent: "asking" },
    { type: "turn", id: "end", seq: seq++ },
  ];
  assert.deepEqual(deriveTurnFolds(events, false, true).get("start")?.hidden, [
    "done",
    "failed",
  ]);
});

test("failed edits fold without contributing to the file list or totals", () => {
  const failed = {
    ...edit("failed", "rejected.ts"),
    result: { text: "Error", isError: true, truncated: false },
  };
  const events = [user("start"), failed];
  const only = deriveTurnFolds(events, false, true).get("start");
  assert.deepEqual(only?.hidden, ["failed"]);
  assert.equal(only?.files, undefined);
  const mixed = deriveTurnFolds(
    [...events, edit("ok", "accepted.ts")],
    false,
    true,
  ).get("start");
  assert.equal(mixed?.added, 1);
  assert.equal(mixed?.removed, 0);
  assert.deepEqual(mixed?.files?.().map((file) => file.path), ["accepted.ts"]);
});

test("turn folds follow the loaded turn boundaries and current activity", () => {
  const work = [user("start"), thinking("work")];
  const reply: ChatEvent = {
    type: "assistant",
    id: "reply",
    seq: seq++,
    text: "Checking",
  };
  const partial = { ...reply, partial: true };
  const end: ChatEvent = { type: "turn", id: "end", seq: seq++ };
  const stop: ChatEvent = {
    type: "notice",
    id: "stop",
    seq: seq++,
    text: "Stopped by you",
  };
  const next = user("next");
  const pending = user("pending-send");
  const queue = user("queue-one");
  const terminal = [end, ...work, reply];
  const cases: [
    name: string,
    events: ChatEvent[],
    active: boolean,
    expected: string[],
  ][] = [
    ["terminal tab switch mid turn", terminal, false, []],
    ["permission gap", [end, ...work, read("check")], false, []],
    ["terminal steer", [...terminal, next], true, []],
    ["terminal steer then idle", [...terminal, next], false, ["start"]],
    ["terminal pending send", [...terminal, pending], true, []],
    ["terminal queue", [...terminal, queue], false, []],
    ["hard end", [...work, end], true, ["start"]],
    ["turn on an older page", [thinking("old"), end, ...work], false, ["old"]],
    ["idle stream", [...work, reply], false, ["start"]],
    [
      "live session looks idle while a tool awaits its result",
      [...work, tool("wait", { kind: "read", path: "a.ts" }, null), reply],
      false,
      [],
    ],
    [
      "background wake after idle stream",
      [...work, reply, thinking("wake")],
      true,
      [],
    ],
    ["stream send pending", [...work, reply, pending], true, ["start"]],
    [
      "stream send landed",
      [...work, reply, next, read("new")],
      true,
      ["start"],
    ],
    ["stream user closes work", [...work, next], true, ["start"]],
    ["pending before reply", [...work, pending], true, []],
    ["pending during partial", [...work, partial, pending], true, []],
    [
      "pending after ended reply",
      [...work, { ...partial, ended: true }, pending],
      true,
      ["start"],
    ],
    ["stream queue", [...work, reply, queue], true, []],
    ["stream partial", [...work, partial], false, []],
    [
      "context cleared",
      [...work, { type: "context_cleared", id: "clear", seq: seq++ }],
      true,
      ["start"],
    ],
    ["stopped turn", [...work, { ...end, stopped: true }], false, []],
    ["stop with queue", [...work, stop, queue, pending], false, []],
    ["stop then new turn", [...work, stop, next], true, ["start"]],
    [
      "stopped error",
      [
        ...work,
        { type: "error", id: "err", text: "Lost", stopped: true, seq: seq++ },
      ],
      false,
      [],
    ],
    [
      "late rows after stop",
      [...work, stop, thinking("late"), reply, end],
      false,
      [],
    ],
  ];
  for (const [name, events, active, expected] of cases) {
    const folds = deriveTurnFolds(events, active, true);
    assert.deepEqual([...folds.keys()], expected, name);
  }
});

test("a running group opens past a failed sibling unless explicitly closed", () => {
  const items = groupChatEvents(
    [
      read("first"),
      tool("wait", { kind: "read", path: "a.ts" }, null),
      bash("failed", { text: "Failed", isError: true, truncated: false }),
    ],
    true,
    true,
    true,
  );
  assert.deepEqual([...openGroupIds(items, true, new Map())], ["first"]);
  assert.equal(openGroupIds(items, true, new Map([["wait", false]])).size, 0);
});

test("a failed sibling leaves the pending tool running only in the last work run", () => {
  const pending = tool("wait", { kind: "read", path: "test.ts" }, null);
  const failed = bash("bad", {
    text: "Failed",
    isError: true,
    truncated: false,
  });
  for (const [tail, running] of [
    [[], true],
    [[read("more")], true],
    [[user("later")], false],
  ] as const) {
    const [item] = groupChatEvents(
      [pending, failed, ...tail],
      true,
      true,
      true,
    );
    assert.equal(item.kind === "event" && item.running, running);
  }
});

test("the prompt identifies a fold before and after its turn row lands, with a boundary fallback", () => {
  const page: ChatEvent[] = [
    thinking("partial"),
    { type: "turn", id: "end", seq: seq++, durationMs: 3200 },
    thinking("wake"),
    { type: "assistant", id: "done", seq: seq++, text: "Finished" },
  ];
  const folds = deriveTurnFolds(page, false, true);
  assert.deepEqual(folds.get("partial")?.hidden, ["partial"]);
  assert.equal(folds.get("partial")?.label, "Worked for 3.2s");
  assert.equal(folds.has("wake"), false);
  const full = deriveTurnFolds(
    [user("start"), read("prior"), ...page],
    true,
    true,
  );
  assert.equal(folds.get("partial")?.key, "fold:end");
  const before = deriveTurnFolds(
    [user("start"), read("prior"), page[0]],
    false,
    true,
  );
  assert.equal(before.get("start")?.key, "fold:start");
  assert.equal(full.get("start")?.key, before.get("start")?.key);
  assert.deepEqual(full.get("start")?.hidden, ["prior", "partial"]);
});

test("stopped work stays open until a real user turn starts", () => {
  for (const stop of [
    { type: "notice", text: "Stopped by you" },
    { type: "turn", stopped: true },
  ] as const) {
    const events = [
      user("u"),
      thinking("t"),
      { ...stop, id: "stop", seq: seq++ },
    ];
    assert.equal(deriveTurnFolds(events, false, true).size, 0);
    assert.equal(
      deriveTurnFolds([...events, user("next")], true, true).get("u")?.label,
      "You stopped this response",
    );
  }
});

test("edits accumulate per path in transcript order including child edits", () => {
  const events: ChatEvent[] = [
    user("u"),
    edit("first", "a.ts"),
    agent("agent", "done"),
    { ...edit("child", "b.ts"), parent: "agent" },
    edit("again", "a.ts"),
    { type: "turn", id: "end", seq: seq++, durationMs: 3000 },
  ];
  const fold = deriveTurnFolds(events, true, true).get("u");
  assert.equal(fold?.label, "Worked for 3s");
  assert.deepEqual(
    fold?.files?.().map((file) => [file.path, file.added]),
    [
      ["a.ts", 2],
      ["b.ts", 1],
    ],
  );
  assert.equal(deriveTurnFolds([user("single")], false, true).size, 0);
});

test("turn time includes the last tool result with short durations at full precision", () => {
  for (const [at, label] of [
    ["00.125", "125ms"],
    ["02.255", "2.3s"],
    ["59.500", "1m 0s"],
  ]) {
    const events: ChatEvent[] = [
      { ...user("start"), at: "2025-01-01T00:00:00Z" },
      bash("tool", {
        text: "",
        isError: false,
        truncated: false,
        at: "2025-01-01T00:00:" + at + "Z",
      }),
    ];
    assert.equal(
      deriveTurnFolds(events, false, true).get("start")?.label,
      "Worked for " + label,
    );
  }
});

test("a trailing tool without a result folds only after the session ends", () => {
  const events = [
    user("start"),
    tool("wait", { kind: "read", path: "a.ts" }, null),
  ];
  assert.equal(deriveTurnFolds(events, true, true).size, 0);
  assert.equal(deriveTurnFolds(events, false, true).size, 0);
  assert.equal(deriveTurnFolds(events, false, false).size, 1);
});

test("a silent background response cannot hide the visible final answer", () => {
  const events: ChatEvent[] = [
    user("u"),
    thinking("check"),
    { type: "assistant", id: "final", seq: seq++, text: "Ready" },
    {
      type: "assistant",
      id: "silent",
      seq: seq++,
      text: "No response requested.",
    },
  ];
  assert.deepEqual(deriveTurnFolds(events, false, true).get("u")?.hidden, [
    "check",
  ]);
});

test("closed turn summaries do not read edit hunks", () => {
  let reads = 0;
  const change = tool("edit", {
    kind: "edit",
    path: "a.ts",
    added: 1,
    removed: 0,
    truncated: false,
    get hunks() {
      reads++;
      return [];
    },
  });
  const fold = deriveTurnFolds([user("start"), change], false, true).get(
    "start",
  );
  assert.equal(reads, 0);
  assert.equal(fold?.added, 1);
  assert.equal(fold?.files?.().length, 1);
  assert.ok(reads > 0);
});
