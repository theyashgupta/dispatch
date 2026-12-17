import test from "node:test";
import assert from "node:assert/strict";
import type { SessionActivity } from "../../shared/session-activity.js";
import {
  currentActivity,
  publishActivity,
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
