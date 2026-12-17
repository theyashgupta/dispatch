import test from "node:test";
import assert from "node:assert/strict";
import { isUserReply, noticeOf } from "./card-notice.js";
import type { ColumnDecision } from "./decide-column.js";

const decision = (
  kind: ColumnDecision["kind"],
  reason: string,
  column: ColumnDecision["column"] = "needs_input",
): ColumnDecision => ({ kind, reason, column });

void test("noticeOf marks an equal reason as a repeat and another reason as new", () => {
  const first = noticeOf(undefined, decision("status_word", "pick a name"));
  assert.equal(first.repeat, undefined);
  assert.equal(
    noticeOf(first, decision("status_word", "pick a name")).repeat,
    true,
  );
  assert.equal(
    noticeOf(first, decision("status_word", "pick a colour")).repeat,
    undefined,
  );
  assert.equal(
    noticeOf(first, decision("status_word", "pick a name", "agent_done"))
      .repeat,
    undefined,
  );
  assert.equal(
    noticeOf(first, decision("dialog", "pick a name")).repeat,
    undefined,
  );
});

void test("noticeOf compares only the kind of a turn that ended with no status word", () => {
  const first = noticeOf(undefined, decision("turn_ended", "text one"));
  const second = noticeOf(first, decision("turn_ended", "text two"));
  assert.deepEqual(second, { key: "turn_ended", repeat: true });
  assert.equal(
    noticeOf(second, decision("turn_ended", "text three")).repeat,
    true,
  );
});

void test("isUserReply refuses only the report of a background task", () => {
  assert.equal(isUserReply("<task-notification>\n<task-id>x"), false);
  assert.equal(isUserReply("look at <task-notification>"), true);
  assert.equal(isUserReply(undefined), true);
});
