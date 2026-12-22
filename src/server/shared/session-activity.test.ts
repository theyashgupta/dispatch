import test from "node:test";
import assert from "node:assert/strict";
import type { SessionActivity } from "../../shared/session-activity.js";
import {
  forgetChat,
  liveChatId,
  clearDisplay,
  displayBatch,
  subscribeChat,
  streamAnswer,
  currentActivity,
  publishActivity,
  publishActiveActivity,
  subscribeActivity,
} from "./session-activity.js";

const act = (label: string, at = "t1"): SessionActivity => ({
  items: [{ kind: "status", label }],
  at,
});

void test("an identical items list is not sent twice, even with a new time", () => {
  const seen: SessionActivity[] = [];
  const off = subscribeActivity("dedupe", (a) => seen.push(a));
  publishActivity("dedupe", act("Effecting", "t1"));
  publishActivity("dedupe", act("Effecting", "t2"));
  publishActivity("dedupe", act("Pondering", "t3"));
  off();
  assert.deepEqual(
    seen.map((a) => a.items[0]?.label),
    ["Effecting", "Pondering"],
  );
});

void test("null clears with an empty items list once, and current is dropped", () => {
  const seen: SessionActivity[] = [];
  publishActivity("clear", act("Effecting"));
  assert.equal(currentActivity("clear")?.items.length, 1);
  const off = subscribeActivity("clear", (a) => seen.push(a));
  publishActivity("clear", null);
  publishActivity("clear", null);
  off();
  assert.deepEqual(
    seen.map((a) => a.items),
    [[]],
  );
  assert.equal(currentActivity("clear"), undefined);
});

void test("unsubscribe stops delivery and keys are separate", () => {
  const seen: string[] = [];
  const off = subscribeActivity("a", (a) => seen.push(a.items[0].label));
  publishActivity("b", act("Other"));
  publishActivity("a", act("One"));
  off();
  publishActivity("a", act("Two"));
  assert.deepEqual(seen, ["One"]);
});

void test("only the active session of a card publishes or clears the activity", () => {
  publishActiveActivity("c1", "s1", "s1", act("Effecting"));
  assert.equal(currentActivity("c1")?.items[0]?.label, "Effecting");
  publishActiveActivity("c1", "s2", "s1", act("Other"));
  assert.equal(currentActivity("c1")?.items[0]?.label, "Effecting");
  publishActiveActivity("c1", "s2", "s1", null);
  assert.equal(currentActivity("c1")?.items[0]?.label, "Effecting");
  publishActiveActivity("c1", "s2", undefined, act("Other"));
  assert.equal(currentActivity("c1")?.items[0]?.label, "Effecting");
  publishActiveActivity("c1", "s1", "s1", null);
  assert.equal(currentActivity("c1"), undefined);
});

void test("a live item keeps its first start time, so a one second jitter is not sent", () => {
  const tool = (label: string, startedAt: string): SessionActivity => ({
    items: [{ kind: "tool", label, startedAt }],
    at: "t",
  });
  const seen: SessionActivity[] = [];
  const off = subscribeActivity("jitter", (a) => seen.push(a));
  publishActivity("jitter", tool("Bash · a", "10:00:00"));
  publishActivity("jitter", tool("Bash · a", "10:00:01"));
  publishActivity("jitter", tool("Bash · b", "10:00:05"));
  off();
  assert.deepEqual(
    seen.map((a) => a.items[0]?.startedAt),
    ["10:00:00", "10:00:05"],
  );
  assert.equal(currentActivity("jitter")?.items[0]?.startedAt, "10:00:05");
});

void test("a trailing chat event coalesces updates, replays and survives stop", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: string[] = [];
  const off = subscribeChat("s", (d) => seen.push(d.text));
  const answer = streamAnswer("s");
  answer.start("first");
  answer.append("a");
  answer.append("b");
  t.mock.timers.tick(79);
  assert.deepEqual(seen, []);
  t.mock.timers.tick(1);
  answer.append("c");
  answer.stop();
  t.mock.timers.tick(100);
  assert.deepEqual(seen, ["ab", "abc"]);
  subscribeChat("s", (d) => {
    assert.equal(d.type, "assistant");
    assert.equal(d.id, "first:0");
    assert.equal(d.partial, true);
    assert.equal(d.text, "abc");
  })();
  answer.clear();
  assert.equal(seen.at(-1), "abc");
  off();
});

void test("late display batches cannot replace the next answer", () => {
  const seen: string[] = [];
  const off = subscribeChat("ordered", (answer) => seen.push(answer.text));
  const send = (turn: string, id: string, text: string) =>
    displayBatch("ordered", { turn, id, text, index: 0, final: true });
  send("one", "a", "first");
  clearDisplay("ordered");
  send("one", "b", "continued");
  send("two", "c", "next");
  send("one", "a", "late");
  send("two", "d", "last");
  send("two", "c", "late");
  assert.deepEqual(seen, ["first", "first", "continued", "next", "last"]);
  off();
});

void test("only the newest of 250 answers replays", () => {
  const stream = streamAnswer("multi");
  for (let n = 0; n < 250; n++) {
    stream.start(String(n));
    stream.append(String(n));
    stream.stop();
  }
  const seen: string[] = [];
  subscribeChat("multi", (event) => seen.push(event.text))();
  assert.deepEqual(seen, ["249"]);
});

void test("the next turn ends pending output without a blank update", () => {
  const stream = streamAnswer("held");
  stream.start("first");
  stream.append("not saved yet");
  stream.clear();
  const seen: string[] = [];
  subscribeChat("held", (event) => {
    assert.equal(event.ended, true);
    seen.push(event.text);
  })();
  assert.deepEqual(seen, ["not saved yet"]);
});

void test("different text blocks do not concatenate", () => {
  const stream = streamAnswer("blocks");
  const seen: string[] = [];
  const off = subscribeChat("blocks", (event) =>
    seen.push(event.id + " " + event.text),
  );
  stream.start("m");
  stream.append("a", 1);
  stream.append("b", 1);
  stream.append("c", 3);
  stream.stop();
  assert.deepEqual(seen, ["m:1 ab", "m:3 c"]);
  off();
});

void test("both answer sources stop at the transcript text limit", () => {
  const text = "a".repeat(70000);
  const stream = streamAnswer("cap");
  stream.append(text);
  stream.stop();
  displayBatch("terminal", {
    id: "msg",
    turn: "t",
    text,
    index: 0,
    final: true,
  });
  const lengths: number[] = [];
  for (const key of ["cap", "terminal"])
    subscribeChat(key, (event) => lengths.push(event.text.length))();
  assert.deepEqual(lengths, [65536, 65536]);
});

void test("forgetting an answer cancels queued writes and drops buffered batches", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = "remove";
  const answer = streamAnswer(session);
  answer.append("pending");
  displayBatch(session, {
    turn: "turn",
    id: "m",
    index: 1,
    text: "stale",
    final: true,
  });
  forgetChat(session);
  t.mock.timers.tick(100);
  const seen: string[] = [];
  const off = subscribeChat(session, (event) => seen.push(event.text));
  displayBatch(session, {
    turn: "turn",
    id: "m",
    index: 0,
    text: "fresh",
    final: false,
  });
  assert.deepEqual(seen, ["fresh"]);
  off();
});

for (const session of ["__proto__", "constructor", "toString"]) {
  void test(`an unknown session named ${session} has no chat to replay`, () => {
    forgetChat(session);
    assert.equal(liveChatId(session), null);
    const off = subscribeChat(session, () =>
      assert.fail("unexpected chat event"),
    );
    forgetChat(session);
    off();
  });
}

void test("stopping a forgotten stream cannot publish a pending answer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = "forgotten";
  const stream = streamAnswer(session);
  stream.append("pending");
  forgetChat(session);
  const off = subscribeChat(session, () =>
    assert.fail("forgotten answer published"),
  );
  stream.stop();
  t.mock.timers.tick(100);
  assert.equal(liveChatId(session), null);
  off();
});
