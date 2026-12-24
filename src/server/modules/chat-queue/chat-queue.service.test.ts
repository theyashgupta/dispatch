import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { BOARD_DB_PATH } = await import("../../store/board-db.js");
const queue = await import("./chat-queue.service.js");
await store.load();
const db = new DatabaseSync(BOARD_DB_PATH);
after(() => {
  db.close();
  env.cleanup();
});

function message(sessionId: string, id: string, text = id) {
  return {
    sessionId,
    ownerId: "owner",
    system: false,
    id,
    text,
    files: [{ name: "note", kind: "file", bytes: "private" }],
    state: "waiting" as const,
  };
}

function row(id: string) {
  return db.prepare("SELECT * FROM queued_messages WHERE id=?").get(id);
}

void test("only one claim wins and a repeated add returns the existing state", () => {
  const input = message("claim", "one");
  assert.equal(queue.addMessage(input), "waiting");
  assert.equal(queue.finishTurn("claim", null, "one"), true);
  assert.equal(queue.finishTurn("claim", null, "one"), false);
  assert.equal(queue.addMessage({ ...input, text: "changed" }), "sending");
  assert.equal(row("one")?.text, "one");
  assert.equal(row("one")?.rev, 2);
  assert.throws(() => queue.addMessage({ ...input, sessionId: "other" }));
});

void test("a second sender fails synchronously and a handoff frees the slot", () => {
  queue.addMessage({ ...message("handoff", "first"), state: "sending" });
  queue.addMessage(message("handoff", "second"));
  assert.throws(() => queue.finishTurn("handoff", null, "second"), /UNIQUE/);
  assert.equal(row("second")?.state, "waiting");
  assert.equal(queue.finishTurn("handoff", "first", "second"), true);
  assert.equal(row("second")?.state, "sending");
});

void test("receipts erase content and keep only the latest fifty per session", () => {
  for (let n = 0; n < 52; n++) {
    const id = "receipt-" + String(n);
    queue.addMessage(message("receipts", id));
    assert.equal(
      row(id)?.files,
      JSON.stringify([{ name: "note", kind: "file" }]),
    );
    if (n % 2) queue.dropMessages("receipts", [id], false);
    else {
      queue.finishTurn("receipts", null, id);
      queue.finishTurn("receipts", id);
    }
    assert.equal(row(id)?.state, n % 2 ? "removed" : "delivered");
    assert.equal(row(id)?.text, "");
    assert.equal(row(id)?.files, "[]");
  }
  assert.equal(row("receipt-1"), undefined);
  assert.ok(row("receipt-2"));
});

void test("held text follows position across drops until a user send", () => {
  for (const id of ["z", "empty", "a"])
    queue.addMessage(message("drops", id, id === "empty" ? "" : id));
  queue.dropMessages("drops", ["a", "empty"], true);
  queue.dropMessages("drops", ["z"], true);
  const id = "e832a684-a482-4d10-82a4-fc7b93312281";
  queue.addMessage({ ...message("drops", id, "Continue"), system: true });
  assert.equal(row(id)?.system, 1);
  assert.equal(row(id)?.text, "Continue");
  assert.equal(row("z")?.system, 0);
  assert.equal(queue.unsentText("drops"), "z\n\na");
  queue.dropMessages("drops", [id], true);
  assert.equal(queue.unsentText("drops"), "z\n\na\n\nContinue");
  assert.equal(queue.addMessage(message("drops", id)), "held");
  assert.equal(queue.unsentText("drops"), "z\n\na\n\nContinue");
  queue.addMessage(message("drops", "clear"));
  assert.equal(queue.unsentText("drops"), null);
  assert.equal(row("z")?.state, "removed");
});

void test("an insert error reaches the caller and leaves held text intact", () => {
  queue.addMessage(message("error", "keep"));
  queue.dropMessages("error", ["keep"], true);
  db.exec(
    "CREATE TRIGGER reject_add BEFORE INSERT ON queued_messages BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    assert.throws(
      () => queue.addMessage(message("error", "reject")),
      /write failed/,
    );
    assert.equal(row("reject"), undefined);
    assert.equal(queue.unsentText("error"), "keep");
  } finally {
    db.exec("DROP TRIGGER reject_add");
  }
});

void test("boot deletes open rows and preserves receipts", () => {
  queue.addMessage({ ...message("boot", "sent"), state: "sending" });
  queue.finishTurn("boot", "sent");
  queue.addMessage(message("boot", "removed"));
  queue.dropMessages("boot", ["removed"], false);
  queue.addMessage(message("boot", "held"));
  queue.dropMessages("boot", ["held"], true);
  queue.addMessage({
    ...message("boot", "sending"),
    state: "sending",
    system: true,
  });
  queue.addMessage({ ...message("boot", "waiting"), system: true });
  queue.addMessage({ ...message("boot", "failed"), system: true });
  db.exec("UPDATE queued_messages SET state='failed' WHERE id='failed'");
  queue.sweepQueue();
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM queued_messages WHERE state NOT IN ('removed','delivered')",
      )
      .get()?.n,
    0,
  );
  assert.ok(row("sent"));
  assert.ok(row("removed"));
});

void test("a failed handoff retries delivery without claiming the next message", () => {
  queue.addMessage({ ...message("retry", "current"), state: "sending" });
  queue.addMessage(message("retry", "next"));
  db.exec(
    "CREATE TRIGGER reject_claim BEFORE UPDATE ON queued_messages WHEN NEW.state='sending' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    assert.equal(queue.endMessage("retry", "current", "next"), false);
    assert.equal(row("current")?.state, "sending");
    assert.equal(row("next")?.text, "next");
  } finally {
    db.exec("DROP TRIGGER reject_claim");
  }
  assert.equal(queue.unsentText("retry"), null);
  assert.equal(row("current")?.state, "delivered");
  assert.equal(row("next")?.state, "waiting");
  queue.settleMessages("retry", ["next"], true);
  assert.equal(queue.unsentText("retry"), "next");
});
