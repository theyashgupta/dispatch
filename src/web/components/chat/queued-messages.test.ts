import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { focusAfterRemove, queuePreview } from "./queued-messages.js";

function row(
  position: number,
  state: QueueRow["state"] = "waiting",
  reason: string | null = null,
): QueueRow {
  return {
    id: String(position),
    ownerId: "owner",
    sessionId: "session",
    position,
    state,
    reason,
    text: "Check this",
    files: [],
    rev: 1,
    holdId: null,
  };
}

function presentation(state: QueueRow["state"], reason: string | null = null) {
  return queuePreview([row(1, state, reason)], false).visible[0]?.presentation;
}

test("queue warnings name the session agent", () => {
  const rows = [
    row(1, "failed", "unknown"),
    row(2, "failed", "memory-pressure"),
    row(3, "held", "claude-missing"),
  ];
  const { visible } = queuePreview(rows, true, false, "Codex");
  assert.equal(
    visible[0].presentation.label,
    "Codex possibly has this message",
  );
  assert.equal(
    visible[1].presentation.detail,
    "there is not enough free memory to start Codex",
  );
  assert.equal(visible[2].presentation.detail, "Dispatch could not find Codex");
});

test("waiting and held rows offer different send actions", () => {
  assert.deepEqual(presentation("waiting"), {
    label: "Sends after this turn",
    send: "Send next",
    detail: "",
    copy: false,
  });
  assert.deepEqual(presentation("held", "stopped"), {
    label: "Held",
    send: "Send now",
    detail: "you stopped the turn",
    copy: false,
  });
  assert.deepEqual(
    presentation("held", "the turn was stopped"),
    presentation("held", "stopped"),
  );
  assert.equal(
    presentation("held", "the turn failed")?.detail,
    "the turn failed",
  );
  assert.equal(
    presentation("held", "usage-limit")?.detail,
    "the usage limit was reached",
  );
  assert.equal(presentation("held", "restart")?.detail, "Dispatch restarted");
});

test("only uncertain delivery warns that Claude may have the message and offers Copy", () => {
  assert.deepEqual(presentation("failed", "not-sent"), {
    label: "Not sent",
    send: "Send again",
    detail: "the session did not accept the message",
    copy: false,
  });
  const uncertain = presentation("failed", "unknown");
  assert.equal(uncertain?.send, "Send again");
  assert.equal(uncertain?.copy, true);
  assert.equal(uncertain?.label, "Claude possibly has this message");
  assert.equal(uncertain?.detail, "");
});

test("held rows explain when an earlier message failed", () => {
  for (const reason of ["not-sent", "file-missing"]) {
    assert.equal(
      presentation("held", reason)?.detail,
      "an earlier message was not sent",
    );
  }
  assert.equal(
    presentation("failed", "file-missing")?.detail,
    "an attached file is missing",
  );
});

test("unrecognized reasons never appear in the row", () => {
  for (const reason of [null, "internal error", "constructor"]) {
    assert.equal(presentation("held", reason)?.label, "Held");
    assert.equal(presentation("held", reason)?.detail, "");
    assert.equal(presentation("failed", reason)?.label, "Not sent");
    assert.equal(presentation("failed", reason)?.detail, "");
    assert.equal(presentation("failed", reason)?.copy, false);
  }
});

test("an empty queue has no visible or held messages", () => {
  const preview = queuePreview([], false);
  assert.equal(preview.count, 0);
  assert.deepEqual(preview.visible, []);
  assert.equal(preview.held, undefined);
});

test("only queued rows count toward the disclosure and hidden holds still allow release", () => {
  const rows = [
    row(1, "sending"),
    row(2),
    row(3, "removed"),
    row(4),
    row(5, "delivered"),
    row(6),
  ];
  const short = queuePreview(rows, false);
  assert.equal(short.collapsible, false);
  assert.equal(short.visible.length, 3);
  const held = row(7, "held");
  const long = [...rows, held];
  const preview = queuePreview(long, false);
  assert.equal(preview.count, 4);
  assert.equal(preview.collapsible, true);
  assert.equal(preview.held, held);
  assert.deepEqual(
    preview.visible.map((item) => item.row.position),
    [2, 4],
  );
  assert.deepEqual(
    queuePreview(long, true).visible.map((item) => item.row.position),
    [2, 4, 6, 7],
  );
});

test("focus follows the next row, the last remaining row, or the composer", () => {
  assert.equal(focusAfterRemove(1, 3, undefined), 1);
  assert.equal(focusAfterRemove(2, 2, "removed"), 1);
  assert.equal(focusAfterRemove(0, 0, undefined), null);
});

test("leaving the preview without removal does not move focus", () => {
  assert.equal(focusAfterRemove(0, 1, "sending"), undefined);
  assert.equal(focusAfterRemove(0, 0, "delivered"), undefined);
  assert.equal(focusAfterRemove(1, 2, "waiting"), undefined);
});

test("unconfirmed steers retain text and offer a manual retry", () => {
  assert.match(
    presentation("failed", "steer-unknown").label,
    /may not have been delivered/,
  );
  assert.equal(presentation("failed", "steer-unknown")?.copy, true);
});

test("only the active session can release a batch", () => {
  const other = { ...row(1, "held"), sessionId: "earlier" };
  const here = row(2, "held");
  const view = queuePreview([other, here], false, false, "Codex", "session");
  assert.equal(view.held, here);
  assert.equal(view.visible[0].otherSession, true);
  assert.equal(view.visible[1].otherSession, false);
  assert.equal(
    queuePreview([other], false, false, "Codex", "session").held,
    undefined,
  );
});

test("a send in another session stays visible without appearing in this transcript", () => {
  const view = queuePreview([row(1, "sending")], false, false, "Codex", "new");
  assert.equal(view.visible[0].presentation.label, "Sending");
  assert.equal(view.visible[0].otherSession, true);
});
