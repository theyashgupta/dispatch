import test, { after, type TestContext } from "node:test";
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
  assert.equal(queue.endMessage("claim", null, "one"), true);
  assert.equal(queue.addMessage({ ...input, text: "changed" }), "sending");
  assert.equal(row("one")?.text, "one");
  assert.equal(row("one")?.rev, 2);
  assert.equal(queue.endMessage("claim", null, "one"), false);
  assert.equal(row("one")?.state, "delivered");
  assert.throws(() => queue.addMessage({ ...input, sessionId: "other" }));
});

void test("a second sender fails synchronously and a handoff frees the slot", () => {
  queue.addMessage({ ...message("handoff", "first"), state: "sending" });
  queue.addMessage(message("handoff", "second"));
  assert.throws(
    () =>
      db.exec("UPDATE queued_messages SET state='sending' WHERE id='second'"),
    /UNIQUE constraint failed: queued_messages\.session_id/,
  );
  assert.equal(row("second")?.state, "waiting");
  assert.equal(queue.endMessage("handoff", "first", "second"), true);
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
    if (n % 2) queue.settleMessages("receipts", [id], false);
    else {
      queue.endMessage("receipts", null, id);
      queue.endMessage("receipts", id);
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
  queue.settleMessages("drops", ["a", "empty"], true);
  queue.settleMessages("drops", ["z"], true);
  const id = "e832a684-a482-4d10-82a4-fc7b93312281";
  queue.addMessage({ ...message("drops", id, "Continue"), system: true });
  assert.equal(row(id)?.system, 1);
  assert.equal(row(id)?.text, "Continue");
  assert.equal(row("z")?.system, 0);
  assert.equal(queue.unsentText("drops"), "z\n\na");
  queue.settleMessages("drops", [id], true);
  assert.equal(queue.unsentText("drops"), "z\n\na\n\nContinue");
  assert.equal(queue.addMessage(message("drops", id)), "held");
  assert.equal(queue.unsentText("drops"), "z\n\na\n\nContinue");
  queue.addMessage(message("drops", "clear"));
  assert.equal(queue.unsentText("drops"), null);
  assert.equal(row("z")?.state, "removed");
});

void test("an insert error reaches the caller and leaves held text intact", () => {
  queue.addMessage(message("error", "keep"));
  queue.settleMessages("error", ["keep"], true);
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

void test("boot continues when the queue delete fails", (t: TestContext) => {
  queue.addMessage(message("sweep", "stale"));
  const warn = t.mock.method(console, "warn", () => {});
  db.exec(
    "CREATE TRIGGER reject_sweep BEFORE DELETE ON queued_messages BEGIN SELECT RAISE(ABORT,'delete failed'); END",
  );
  try {
    assert.doesNotThrow(() => queue.sweepQueue());
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(warn.mock.calls[0].arguments, [
      "[stream] message queue sweep failed",
    ]);
  } finally {
    db.exec("DROP TRIGGER reject_sweep");
  }
});

void test("boot deletes open rows and preserves receipts", () => {
  queue.addMessage({ ...message("boot", "sent"), state: "sending" });
  queue.endMessage("boot", "sent");
  queue.addMessage(message("boot", "removed"));
  queue.settleMessages("boot", ["removed"], false);
  queue.addMessage(message("boot", "held"));
  queue.settleMessages("boot", ["held"], true);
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

void test("a new send clears a stale sender after a failed handoff", () => {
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
  assert.equal(row("current")?.state, "sending");
  queue.addMessage({ ...message("retry", "replacement"), state: "sending" });
  assert.equal(row("current")?.state, "delivered");
  assert.equal(row("next")?.state, "waiting");
  queue.settleMessages("retry", ["next"], true);
  assert.equal(queue.unsentText("retry"), "next");
});

void test("a failed hold retries on status without throwing", () => {
  queue.addMessage(message("hold", "saved"));
  db.exec(
    "CREATE TRIGGER reject_hold BEFORE UPDATE ON queued_messages WHEN NEW.state='held' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    queue.settleMessages("hold", ["saved"], true);
    assert.equal(queue.unsentText("hold"), null);
  } finally {
    db.exec("DROP TRIGGER reject_hold");
  }
  assert.equal(queue.unsentText("hold"), "saved");
});

async function fakeStream(t: TestContext, key: string) {
  const stream = await import("../../services/orchestration/stream-session.js");
  const { getProvider } = await import("../providers/index.js");
  const adapter = getProvider("claude");
  const sent: string[] = [];
  let receive!: (line: string) => void;
  let exit!: () => void;
  const exited = new Promise<{ code: number; signal: null }>((resolve) => {
    exit = () => resolve({ code: 0, signal: null });
  });
  const spawn: typeof adapter.spawnStream = (_, __, line) => {
    receive = line;
    return {
      exited,
      stop() {
        exit();
        return exited;
      },
      write(value) {
        const frame = JSON.parse(value) as {
          type: string;
          message?: { content: string };
        };
        if (frame.type === "user" && frame.message)
          sent.push(frame.message.content);
      },
    };
  };
  t.mock.method(adapter, "spawnStream", spawn);
  const launch = { argv: [], env: {}, cwd: env.root };
  const done = () => Promise.resolve();
  stream.setStreamOwner("review", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => Promise.resolve(launch),
    setModelChoice: done,
    setState: done,
    addCost: done,
    setContextMax: done,
  });
  t.after(() => stream.stopStream(key));
  await stream.startStream("owner", key, launch, "running");
  return {
    sent,
    send: (text: string) => stream.sendStream("owner", key, text),
    status: () => stream.streamStatus("owner", key),
    stop: (why?: string) => stream.stopStream(key, why),
    result: () =>
      receive(JSON.stringify({ type: "result", subtype: "success" })),
  };
}

void test("a Claude stream queues a steer request", async (t) => {
  const key = "review:plain";
  const s = await fakeStream(t, key);
  assert.ok(!s.status().canSteer);
  assert.equal(
    queue.enqueueMessage({ ...message(key, "follow"), files: [] }, 0, "steer"),
    "waiting",
  );
  assert.deepEqual(s.sent, ["running"]);
  assert.equal(s.status().queued, 1);
  s.result();
  await new Promise(setImmediate);
  assert.deepEqual(s.sent, ["running", "follow"]);
  s.result();
  await new Promise(setImmediate);
});

void test("a failed claim returns the entire queue to the composer", async (t) => {
  const s = await fakeStream(t, "review:claim");
  await s.send("first");
  await s.send("second");
  db.exec(
    "CREATE TRIGGER fail_claim BEFORE UPDATE ON queued_messages WHEN NEW.state='sending' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    s.result();
  } finally {
    db.exec("DROP TRIGGER fail_claim");
  }
  assert.deepEqual(s.sent, ["running"]);
  assert.equal(s.status().queued, 0);
  assert.equal(s.status().unsent, "first\n\nsecond");
  assert.equal(
    s.status().notice,
    "2 queued messages were not sent: Dispatch could not save the queue.",
  );
  await s.send("later");
  s.result();
  assert.deepEqual(s.sent, ["running", "later"]);
});

void test("a claim that throws keeps a stored message as a held row", async (t) => {
  const key = "review:claim-held";
  const s = await fakeStream(t, key);
  queue.addMessage({ ...message(key, "claim-held"), files: [] });
  db.exec(
    "CREATE TRIGGER fail_claim BEFORE UPDATE ON queued_messages WHEN NEW.state='sending' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    s.result();
    await new Promise(setImmediate);
  } finally {
    db.exec("DROP TRIGGER fail_claim");
  }
  assert.equal(row("claim-held")?.state, "held");
  assert.equal(row("claim-held")?.reason, "claim-failed");
  assert.deepEqual(s.sent, ["running"]);
});

void test("an overlapping stop with a reason restores the running text", async (t) => {
  const s = await fakeStream(t, "review:stop");
  await Promise.all([s.stop(), s.stop("the spend cap was reached")]);
  assert.equal(s.status().unsent, "running");
  assert.deepEqual(s.sent, ["running"]);
});

function failBootSweep(key: string) {
  queue.addMessage(message(key, `${key}-held`));
  queue.addMessage({ ...message(key, `${key}-waiting`), files: [] });
  queue.settleMessages(key, [`${key}-held`], true);
  db.exec(
    "CREATE TRIGGER reject_sweep BEFORE DELETE ON queued_messages BEGIN SELECT RAISE(ABORT,'delete failed'); END",
  );
  queue.sweepQueue();
}

void test("the first turn after storage recovers never sends a pre-restart message", async (t) => {
  const key = "review:restart";
  failBootSweep(key);
  db.exec("DROP TRIGGER reject_sweep");
  const s = await fakeStream(t, key);
  s.result();
  assert.deepEqual(s.sent, ["running"]);
  assert.equal(row(`${key}-waiting`), undefined);
});

void test("a pending boot sweep hides old rows and blocks writes until recovery", async (t) => {
  const key = "review:recovery";
  const s = await fakeStream(t, key);
  failBootSweep(key);
  const checkEmpty = () => {
    assert.equal(s.status().queued, 0);
    assert.equal(s.status().unsent, null);
    assert.deepEqual(queue.listQueue("owner"), []);
  };
  try {
    checkEmpty();
    assert.deepEqual(queue.sessionRows(key), []);
    assert.equal(queue.queuedCount(key, 1), 0);
    assert.throws(() => queue.addMessage(message(key, "new")), /delete failed/);
    assert.throws(
      () => queue.enqueueMessage(message(key, `${key}-waiting`)),
      /delete failed/,
    );
    assert.equal(row("new"), undefined);
  } finally {
    db.exec("DROP TRIGGER reject_sweep");
  }
  assert.deepEqual(queue.listQueue("owner"), []);
  checkEmpty();
  assert.equal(queue.knownMessage(`${key}-waiting`, key), undefined);
});

void test("boot retries recover only pre-boot user rows of existing listed chats", () => {
  const key = "chat:owner";
  db.exec("INSERT INTO chats VALUES ('owner','{}')");
  const raw = store.messageQueue();
  for (const id of ["waiting", "held", "failed", "sending", "system"]) {
    raw.addMessage({
      ...message(key, "restart-" + id),
      system: id === "system",
      clearHeld: false,
    });
  }
  db.exec(
    "UPDATE queued_messages SET state='held', hold_id='old' WHERE id='restart-held'; UPDATE queued_messages SET state='failed',reason='previous' WHERE id='restart-failed'; UPDATE queued_messages SET state='sending' WHERE id='restart-sending'",
  );
  raw.addMessage({ ...message("chat:missing", "orphan"), ownerId: "missing" });
  raw.dropMessages("chat:missing", ["orphan"], false);
  failBootSweep("review:boot");
  try {
    assert.deepEqual(queue.sessionRows(key), []);
    raw.addMessage({ ...message(key, "later"), clearHeld: false });
    raw.addMessage(message("review:boot", "later-review"));
  } finally {
    db.exec("DROP TRIGGER reject_sweep");
  }
  assert.equal(queue.claimMessage("restart-waiting"), false);
  const h = row("restart-held")?.hold_id;
  assert.ok(h);
  assert.notEqual(h, "old");
  for (const id of ["restart-held", "restart-waiting"]) {
    assert.equal(row(id)?.hold_id, h);
    assert.equal(row(id)?.reason, "restart");
    assert.equal(row(id)?.state, "held");
  }
  assert.equal(row("restart-sending")?.state, "failed");
  assert.equal(row("restart-sending")?.reason, "unknown");
  assert.equal(row("restart-failed")?.reason, "previous");
  assert.equal(row("restart-system"), undefined);
  assert.equal(row("orphan"), undefined);
  assert.equal(row("later")?.state, "waiting");
  assert.equal(row("later-review")?.state, "waiting");
});

void test("steers preserve waiting order and the sending slot", () => {
  const key = "chat:steer";
  const results = new Map<
    string,
    (r: "delivered" | "unknown" | "declined") => void
  >();
  let calls = 0;
  queue.setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
    steer: (input) => (finish) => {
      calls++;
      results.set(input.id, finish);
    },
  });
  queue.addMessage({ ...message(key, "active"), state: "sending" });
  assert.equal(queue.enqueueMessage(message(key, "before")), "waiting");
  const send = (id: string) =>
    queue.enqueueMessage(message(key, id), 0, "steer");
  assert.equal(send("accepted"), "sending");
  assert.equal(send("accepted"), "sending");
  assert.equal(calls, 1);
  assert.equal(queue.messageState("accepted"), "sending");
  assert.ok(!queue.listQueue("owner").some((r) => r.id === "accepted"));
  results.get("accepted")!("delivered");
  assert.equal(send("accepted"), "delivered");
  assert.equal(row("accepted")?.text, "");
  assert.equal(row("active")?.state, "sending");
  send("lost");
  results.get("lost")!("unknown");
  assert.equal(send("lost"), "failed");
  assert.equal(row("lost")?.text, "lost");
  assert.equal(row("lost")?.reason, "steer-unknown");
  send("declined");
  queue.enqueueMessage(message(key, "during"), 0, "queue");
  results.get("declined")!("declined");
  assert.equal(send("declined"), "waiting");
  assert.deepEqual(
    queue.waitingRows(key)?.map((r) => r.id),
    ["before", "during", "declined"],
  );
  assert.equal(calls, 3);
  send("late");
  queue.holdMessages("owner", key, "stop-steer", true);
  results.get("late")!("declined");
  assert.equal(send("late"), "failed");
  assert.equal(row("late")?.text, "late");
  assert.equal(calls, 4);
});

void test("a stream with no steer capability keeps the message waiting", () => {
  queue.setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
  });
  assert.equal(
    queue.enqueueMessage(message("chat:plain", "plain"), 0, "steer"),
    "waiting",
  );
});

void test("a declined card steer stays visible if its queued start fails", () => {
  const key = "card-session";
  const input = message(key, "declined-card");
  let sends = 0;
  queue.setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
    steer: () => (finish) => {
      sends++;
      finish("declined");
    },
  });
  assert.equal(queue.enqueueMessage(input, 0, "steer"), "waiting");
  assert.equal(queue.claimMessage(input.id), true);
  queue.finishTracked(input.id, false);
  assert.match(queue.steerNotice(key) ?? "", /declined-card/);
  queue.sweepQueue();
  assert.equal(queue.enqueueMessage(input, 0, "steer"), "failed");
  assert.equal(sends, 1);
  queue.deleteQueue(key);
  assert.equal(queue.steerNotice(key), null);
});

void test("a card steer cannot replay returned text or disappear on restart", () => {
  const key = "card-restart";
  queue.setQueuePort({
    running: () => false,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
  });
  queue.addMessage(message(key, "returned"));
  queue.settleMessages(key, ["returned"], true);
  queue.enqueueMessage(message(key, "card-first"), 0, "steer");
  assert.equal(queue.claimMessage("card-first"), true);
  queue.enqueueMessage(message(key, "card-second"), 0, "steer");
  assert.deepEqual(
    queue.waitingRows(key)?.map((r) => r.id),
    ["card-second"],
  );
  queue.sweepQueue();
  assert.match(queue.steerNotice(key) ?? "", /card-first.*card-second/s);
  assert.deepEqual(queue.waitingRows(key), []);
});
