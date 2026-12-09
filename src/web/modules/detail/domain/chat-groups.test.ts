import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChatEvent,
  ToolDetail,
  ToolResult,
} from "../../../../shared/transcript-events.js";
import {
  groupChatEvents,
  summarizeWorkGroup,
  toolRowLabel,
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
