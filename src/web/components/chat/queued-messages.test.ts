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
    detail: "The turn was stopped.",
    copy: false,
  });
  assert.deepEqual(
    presentation("held", "the turn was stopped"),
    presentation("held", "stopped"),
  );
  assert.equal(
    presentation("held", "the turn failed")?.detail,
    "The turn failed.",
  );
  assert.equal(
    presentation("held", "usage-limit")?.detail,
    "The usage limit was reached.",
  );
  assert.equal(presentation("held", "restart")?.detail, "Dispatch restarted.");
});

test("only uncertain delivery warns about duplicates and offers Copy", () => {
  assert.deepEqual(presentation("failed", "not-sent"), {
    label: "Not sent",
    send: "Send again",
    detail: "The session did not accept the message.",
    copy: false,
  });
  const uncertain = presentation("failed", "unknown");
  assert.equal(uncertain?.send, "Send again");
  assert.equal(uncertain?.copy, true);
  assert.match(uncertain?.detail ?? "", /twice/);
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
  assert.equal(focusAfterRemove(1, 3), 1);
  assert.equal(focusAfterRemove(2, 2), 1);
  assert.equal(focusAfterRemove(0, 0), null);
});
