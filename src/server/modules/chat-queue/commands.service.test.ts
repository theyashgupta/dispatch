import fsp from "node:fs/promises";
import type { UserContent } from "../providers/index.js";
import { randomUUID } from "node:crypto";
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

function row(id: string) {
  return db.prepare("SELECT * FROM queued_messages WHERE id=?").get(id);
}

function nextDelivery(t: TestContext, id: string) {
  const records = store.messageQueue().records;
  assert.ok(records);
  const save = records.save.bind(records);
  return new Promise<void>((resolve) => {
    t.mock.method(records, "save", (item: Parameters<typeof save>[0]) => {
      save(item);
      if (
        item.id === id &&
        (item.state === "sending" || item.state === "failed")
      )
        resolve();
    });
  });
}

async function fakeStream(
  t: TestContext,
  key: string,
  cold = false,
  prepareQueue?: () => Promise<void>,
) {
  const { getProvider } = await import("../providers/index.js");
  const adapter = getProvider("claude");
  let reject = false;
  const interrupts: string[] = [];
  const sent: UserContent[] = [];
  const states: string[] = [];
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
          message?: { content: UserContent };
        };
        if (value.includes('"interrupt"')) interrupts.push(value);
        if (frame.type === "user" && frame.message) {
          if (reject) return false;
          sent.push(frame.message.content);
        }
      },
    };
  };
  t.mock.method(adapter, "spawnStream", spawn);
  const launch = { argv: [], env: {}, cwd: env.root };
  const done = () => Promise.resolve();
  const { ConflictError } = await import("../../shared/errors/index.js");
  let deny!: () => void;
  const gate = new Promise<never>((_, fail) => {
    deny = () => fail(new ConflictError("cap-reached"));
  });
  const { reviewStreamPort } =
    await import("../../services/orchestration/pr-review-session.js");
  stream.setStreamOwner(key.startsWith("chat:") ? "chat" : "review", {
    prepareQueue,
    checkQueue: (...args) => reviewStreamPort.checkQueue?.(...args),
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => (cold ? gate : Promise.resolve(launch)),
    setModelChoice: done,
    setState: (_owner, _key, state) => {
      states.push(state);
      return done();
    },
    addCost: done,
    setContextMax: done,
  });
  t.after(() => stream.stopStream(key));
  if (!cold) await stream.startStream("owner", key, launch, "running");
  return {
    interrupts,
    sent,
    states,
    interrupt: () => stream.interruptStreamTurn("owner", key),
    ask: () =>
      receive(
        JSON.stringify({
          type: "control_request",
          request_id: "q",
          request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
        }),
      ),
    resolve: () =>
      receive(
        JSON.stringify({ type: "control_cancel_request", request_id: "q" }),
      ),
    deny,
    exit,
    reject: () => {
      reject = true;
    },
    frame: (frame: unknown) => receive(JSON.stringify(frame)),
    hold: (id: string) => stream.holdStream("owner", key, id),
    add: (id: string, text = id) =>
      input.streamSendInput(
        {
          provider: "claude",
          root: env.root,
          ownerId: "owner",
          sessionId: key,
        },
        text,
        [],
        () => {},
        { id },
      ),
    legacy: (text: string) => stream.sendStream("owner", key, text),
    system: () => stream.sendStream("owner", key, "Continue", true),
    status: () => stream.streamStatus("owner", key),
    stop: (why?: string) => stream.stopStream(key, why),
    result: () =>
      receive(JSON.stringify({ type: "result", subtype: "success" })),
  };
}

const stream = await import("../../services/orchestration/stream-session.js");
const input = await import("../../services/orchestration/session-input.js");
void test("hold receipts survive retries and release preserves order after Stop", async (t) => {
  const key = "review:order",
    s = await fakeStream(t, key);
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    h = randomUUID();
  await s.add(a);
  await s.add(b);
  assert.deepEqual(s.hold(h), { stopped: true, restoreText: null });
  assert.equal(s.status().queued, 0);
  assert.equal(await s.add(a), "held");
  await s.add(c);
  s.result();
  assert.deepEqual(s.sent, ["running", c]);
  assert.equal(s.hold(h).stopped, true);
  s.result();
  s.result();
  s.result();
  assert.deepEqual(s.sent, ["running", c, a, b]);
  assert.equal(await s.add(a), "delivered");
  assert.equal(s.hold(randomUUID()).stopped, false);
});
void test("bad input, changed session and capacity refuse without changing held rows", async (t) => {
  const s = await fakeStream(t, "review:full");
  const a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  for (let i = 1; i < 10; i++) await s.add(randomUUID());
  s.hold(randomUUID());
  await assert.rejects(s.add(b, "!bad"), /invalid-text/);
  await assert.rejects(s.add(b), /queue-full/);
  assert.equal(row(b), undefined);
  assert.equal(row(a)?.state, "held");
  await assert.rejects(
    input.streamSendInput(
      {
        provider: "claude",
        root: env.root,
        ownerId: "owner",
        sessionId: "review:other",
      },
      a,
      [],
      () => {},
      { id: a },
    ),
  );
});
void test("write rejection closes the turn and holds the tail", async (t) => {
  const s = await fakeStream(t, "review:closed"),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  await s.add(b);
  s.reject();
  s.result();
  await Promise.resolve();
  assert.equal(row(a)?.reason, "not-sent");
  assert.equal(row(b)?.state, "held");
  assert.equal(s.status().turn, "idle");
});
void test("a stopped turn without a sign stays unknown across an automatic turn", async (t) => {
  const s = await fakeStream(t, "review:unknown"),
    a = randomUUID();
  s.result();
  await s.add(a);
  s.hold(randomUUID());
  s.result();
  s.frame({
    type: "stream_event",
    event: { type: "message_start", message: { id: "auto" } },
  });
  s.result();
  assert.equal(row(a)?.reason, "unknown");
  assert.equal(row(a)?.text, a);
});
void test("an open request delays the claim until resolution", async (t) => {
  const s = await fakeStream(t, "review:question"),
    a = randomUUID();
  s.result();
  s.frame({
    type: "control_request",
    request_id: "q",
    request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
  });
  await s.add(a);
  assert.equal(row(a)?.state, "waiting");
  s.frame({ type: "control_cancel_request", request_id: "q" });
  assert.deepEqual(s.sent, ["running", a]);
});
void test("send next, idle send and release retries", async (t) => {
  const key = "review:next",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID(),
    h = randomUUID();
  await s.add(a);
  await s.add(b);
  await queue.sendNow(b, 1);
  await queue.sendNow(b, 1);
  s.result();
  assert.deepEqual(s.sent, ["running", b]);
  s.hold(h);
  s.result();
  await assert.rejects(queue.release(key, randomUUID()), /hold-changed/);
  await queue.sendNow(a, Number(row(a)?.rev));
  await queue.sendNow(a, 1);
  assert.deepEqual(s.sent, ["running", b, a]);
  await queue.release(key, h);
  await queue.release(key, h);
  queue.deleteQueue(key);
  assert.equal(row(a), undefined);
  assert.equal(row(h), undefined);
});

void test("a matching answer delivers before Stop and exit alone is unknown", async (t) => {
  const s = await fakeStream(t, "review:sign"),
    a = randomUUID(),
    b = randomUUID();
  s.result();
  await s.add(a);
  s.frame({
    type: "stream_event",
    event: { type: "message_start", message: { id: "answer" } },
  });
  assert.equal(row(a)?.state, "delivered");
  s.hold(randomUUID());
  s.result();
  await s.add(b);
  s.exit();
  await Promise.resolve();
  assert.equal(row(b)?.reason, "unknown");
});
void test("stored images and documents are checked again at claim", async (t) => {
  const key = "review:uploads",
    s = await fakeStream(t, key),
    id = randomUUID();
  const { rmSync } = await import("node:fs");
  const data = Buffer.from("GIF89a").toString("base64");
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "read",
    [
      { name: "a.gif", data },
      { name: "b", data: "SGk=" },
    ],
    () => {},
    { id },
  );
  const raw = row(id)?.files;
  assert.equal(typeof raw, "string");
  if (typeof raw !== "string") assert.fail("Missing files");
  const files = JSON.parse(raw) as { id: string }[];
  assert.equal(files.length, 2);
  for (const file of files)
    assert.deepEqual(Object.keys(file).sort(), [
      "id",
      "kind",
      "mime",
      "name",
      "size",
    ]);
  assert.ok(!raw.includes(data));
  const stored = db
    .prepare(
      "SELECT path,sha256 FROM chat_attachments WHERE session_id=? AND id=?",
    )
    .get(key, files[0].id);
  if (typeof stored?.path !== "string" || typeof stored.sha256 !== "string")
    assert.fail("Missing upload");
  assert.equal(stored.sha256.length, 64);
  rmSync(stored.path);
  const delivered = nextDelivery(t, id);
  s.result();
  await delivered;
  assert.equal(row(id)?.state, "failed");
  assert.deepEqual(s.sent, ["running"]);
});
void test("failure holds the tail and a release is repeatable", async (t) => {
  const key = "review:release",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  await s.add(b);
  s.frame({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
  });
  assert.equal(row(a)?.state, "held");
  assert.ok(row(a)?.hold_id);
  const h = String(row(a)?.hold_id);
  await queue.release(key, h);
  await queue.release(key, h);
  assert.deepEqual(s.sent, ["running", a]);
  s.result();
  assert.equal(row(b)?.state, "sending");
});
void test("a refused input leaves the held batch untouched", async (t) => {
  const key = "review:refusal",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  s.hold(randomUUID());
  s.result();
  const before = row(a);
  const { ConflictError } = await import("../../shared/errors/index.js");
  for (const reason of [
    "paused",
    "terminal-open",
    "session-changed",
    "open-request",
  ]) {
    await assert.rejects(
      input.streamSendInput(
        {
          provider: "claude",
          ownerId: "owner",
          root: env.root,
          sessionId: key,
        },
        "text",
        [],
        () => {
          throw new ConflictError(reason);
        },
        { id: b },
      ),
      { code: reason },
    );
    assert.deepEqual(row(a), before);
    assert.equal(row(b), undefined);
  }
});
void test("card and session deletion remove only the associated rows", async () => {
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  const group = await store.createGroupCard(DEFAULT_BOARD_KEY, "group", []);
  assert.ok(group.ok);
  const owner = group.card.id;
  const key = await store.mintHookChannel(owner, randomUUID());
  assert.ok(key);
  const a = randomUUID(),
    b = randomUUID();
  queue.holdMessages(owner, key, a, false);
  queue.holdMessages(owner, randomUUID(), b, false);
  await store.rollbackReservedSession(owner, key);
  assert.equal(row(a), undefined);
  assert.ok(row(b));
  await store.unwindGroup(owner, "todo");
  assert.equal(row(b), undefined);
});
void test("a missing review record removes its queue", async () => {
  const { getReview } =
    await import("../../services/orchestration/pr-review-session.js");
  const id = "one__two__1",
    receipt = randomUUID();
  queue.holdMessages(id, "review:" + id, receipt, false);
  await assert.rejects(getReview(id));
  assert.equal(row(receipt), undefined);
});
void test("Add acknowledges the row before launch and records a cap refusal", async (t) => {
  const s = await fakeStream(t, "review:cold", true),
    id = randomUUID();
  assert.equal(await s.add(id), "waiting");
  assert.equal(row(id)?.state, "waiting");
  s.deny();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(row(id)?.state, "failed");
  assert.equal(row(id)?.reason, "cap-reached");
  assert.equal(await s.add(id), "failed");
  assert.deepEqual(s.sent, []);
});
void test("waiting system messages count in status but stay out of queue commands", async (t) => {
  const key = "review:system",
    s = await fakeStream(t, key);
  await s.system();
  const current = queue.sessionRows(key).find((r) => r.state === "waiting");
  assert.ok(current);
  assert.equal(s.status().queued, 1);
  assert.ok(!queue.listQueue("owner").some((r) => r.id === current.id));
  assert.throws(() => queue.removeMessage(current.id), /row-gone/);
  await assert.rejects(queue.editMessage(current.id, "change", 1), /row-gone/);
  await assert.rejects(queue.sendNow(current.id, 1), /row-gone/);
  const h = randomUUID();
  s.hold(h);
  assert.equal(s.status().queued, 0);
  await queue.release(key, h);
  assert.equal(s.status().unsent, "Continue");
});
void test("a card refuses a pause, a terminal, an open question and an obsolete session before release", async (t) => {
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "card", "");
  const key = await store.mintHookChannel(card.id, randomUUID());
  assert.ok(key);
  await store.setSessionRuntime(card.id, key, "stream");
  const session = card.sessions?.find((x) => x.id === key);
  assert.ok(session);
  const held = randomUUID(),
    id = randomUUID();
  queue.addMessage({
    id: held,
    ownerId: card.id,
    sessionId: key,
    system: false,
    state: "waiting",
    text: "hold",
    files: [],
  });
  queue.holdMessages(card.id, key, randomUUID(), false);
  const before = row(held);
  const refuse = async (candidate: typeof card) => {
    await assert.rejects(input.userSendInput(candidate, "text", [], id), {
      status: 409,
    });
    assert.equal(row(id), undefined);
    assert.deepEqual(row(held), before);
  };
  await refuse({
    ...card,
    paused: { by: "user", pids: [], sessionId: key, at: "now" },
  });
  await refuse({ ...card, sessions: [{ ...session, tmuxSession: "open" }] });
  t.mock.method(
    input.sessionTools,
    "streamStatus",
    (): ReturnType<typeof stream.streamStatus> => ({
      ...stream.streamStatus(card.id, key),
      requests: [
        {
          id: "q",
          kind: "question",
          toolName: "AskUserQuestion",
          summary: "Question",
          input: "",
          canAllowSession: false,
          at: new Date().toISOString(),
        },
      ],
    }),
  );
  await refuse({ ...card, sessions: [{ ...session, state: "needs_input" }] });
  await refuse({
    ...card,
    sessions: [{ ...session, id }],
    activeSessionId: id,
  });
});
void test("a stale tracked sender is unknown when a legacy write takes the slot", async (t) => {
  const key = "review:stale",
    s = await fakeStream(t, key),
    id = randomUUID();
  await s.add(id);
  s.result();
  queue.addMessage({
    id: randomUUID(),
    sessionId: key,
    ownerId: "owner",
    text: "legacy",
    state: "sending",
    system: false,
    files: [],
  });
  assert.equal(row(id)?.reason, "unknown");
  assert.equal(row(id)?.text, id);
});

void test("a legacy send clears held rows while a new hold protects the next batch", async (t) => {
  const key = "review:mixed",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID(),
    h = randomUUID(),
    next = randomUUID();
  await s.add(a);
  s.hold(h);
  s.result();
  await s.legacy("again");
  assert.equal(row(a)?.state, "removed");
  await s.add(b);
  s.hold(next);
  s.result();
  await assert.rejects(queue.release(key, h), /hold-changed/);
  assert.equal(row(b)?.state, "held");
  await queue.release(key, next);
  assert.deepEqual(s.sent, ["running", "again", b]);
});
void test("an idle Send now puts the selected row ahead of the held batch", async (t) => {
  const key = "review:priority",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  await s.add(b);
  s.hold(randomUUID());
  s.result();
  await queue.sendNow(b, 2);
  assert.equal(s.status().queued, 1);
  s.result();
  assert.deepEqual(s.sent, ["running", b, a]);
});
void test("a failed command rolls back release and a repeated edit cannot overwrite a revision", async (t) => {
  const key = "review:rollback",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  s.hold(randomUUID());
  s.result();
  db.exec(
    "CREATE TRIGGER reject_release BEFORE UPDATE ON queued_messages WHEN NEW.state='waiting' BEGIN SELECT RAISE(ABORT,'release failed'); END",
  );
  try {
    await assert.rejects(s.add(b), /release failed/);
  } finally {
    db.exec("DROP TRIGGER reject_release");
  }
  assert.equal(row(b), undefined);
  assert.equal(row(a)?.state, "held");
  await queue.editMessage(a, "edited", 2);
  await queue.editMessage(a, "edited", 2);
  await assert.rejects(queue.sendNow(a, 2), /row-changed/);
  await assert.rejects(queue.editMessage(a, "!bad", 3), /invalid-text/);
  assert.equal(row(a)?.text, "edited");
});

function rejectUpdates(t: TestContext, condition: string) {
  db.exec(
    "CREATE TRIGGER refuse BEFORE UPDATE ON queued_messages WHEN " +
      condition +
      " BEGIN SELECT RAISE(ABORT,'test error'); END",
  );
  const restore = () => db.exec("DROP TRIGGER IF EXISTS refuse");
  t.after(restore);
  return restore;
}
for (const command of ["add", "send", "release"]) {
  void test("review run lock excludes " + command, async (t) => {
    const { holdReviewLocks } =
      await import("../../services/orchestration/pr-review-session.js");
    const key = "review:locked-" + command,
      s = await fakeStream(t, key),
      a = randomUUID(),
      h = randomUUID(),
      b = randomUUID();
    await s.add(a);
    s.hold(h);
    s.result();
    await holdReviewLocks("owner", async () => {
      const action =
        command === "add"
          ? s.add(b)
          : command === "send"
            ? queue.sendNow(a, 2)
            : queue.release(key, h);
      await assert.rejects(action, { code: "run-in-progress" });
    });
    assert.equal(row(b), undefined);
    assert.equal(row(a)?.state, "held");
    assert.deepEqual(s.sent, ["running"]);
  });
}

for (const action of ["result", "interrupt", "stop", "exit"]) {
  void test("a waiting read error does not block " + action, async (t) => {
    const key = "review:read-" + action,
      s = await fakeStream(t, key);
    await s.legacy("cached");
    const records = store.messageQueue().records;
    assert.ok(records);
    const read = t.mock.method(records, "waiting", () => {
      throw new Error("read");
    });
    try {
      if (action === "result") {
        s.result();
        assert.deepEqual(s.sent, ["running", "cached"]);
      }
      if (action === "interrupt") {
        assert.ok(await s.interrupt());
        s.result();
        assert.equal(s.status().turn, "idle");
      }
      if (action === "stop") {
        await s.stop();
        assert.equal(s.status().alive, false);
      }
      if (action === "exit") {
        s.exit();
        await Promise.resolve();
        assert.equal(s.states.at(-1), "idle");
      }
    } finally {
      read.mock.restore();
    }
  });
}
void test("a failed removal is retried before handoff", async (t) => {
  const key = "review:orphan",
    s = await fakeStream(t, key),
    a = randomUUID();
  await s.add(a);
  const restore = rejectUpdates(t, "NEW.state='removed'");
  const stop = await s.interrupt();
  assert.deepEqual(stop?.dropped, [a]);
  restore();
  s.result();
  assert.deepEqual(s.sent, ["running"]);
  assert.equal(row(a)?.state, "removed");
});
for (const action of ["result", "interrupt", "hold", "stop", "exit"]) {
  void test("a failed tracking write does not block " + action, async (t) => {
    const s = await fakeStream(t, "review:finish-" + action);
    s.result();
    await s.add(randomUUID());
    rejectUpdates(t, "OLD.state='sending'");
    if (action === "hold") assert.equal(s.hold(randomUUID()).stopped, true);
    if (action === "interrupt") assert.ok(await s.interrupt());
    if (action === "stop") {
      await s.stop();
      assert.equal(s.status().alive, false);
      return;
    }
    if (action === "exit") {
      s.exit();
      await Promise.resolve();
      assert.equal(s.states.at(-1), "idle");
      return;
    }
    s.result();
    assert.equal(s.status().turn, "idle");
  });
}
for (const action of ["claim", "write"]) {
  void test(
    "a failure while recording a rejected " + action + " is contained",
    async (t) => {
      const s = await fakeStream(t, "review:double-" + action);
      await s.add(randomUUID());
      if (action === "write") s.reject();
      rejectUpdates(
        t,
        action === "claim" ? "OLD.state='waiting'" : "NEW.state='failed'",
      );
      s.result();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(s.status().turn, "idle");
    },
  );
}
void test("failed turn clears a request even with a queued row", async (t) => {
  const s = await fakeStream(t, "review:failed-request"),
    a = randomUUID();
  await s.add(a);
  s.ask();
  s.frame({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
  });
  assert.equal(s.status().requests.length, 0);
  assert.equal(s.states.at(-1), "api_error");
  assert.equal(row(a)?.state, "held");
});
void test("request close publishes idle if the waiting row was removed", async (t) => {
  const s = await fakeStream(t, "review:idle-request"),
    a = randomUUID();
  await s.add(a);
  s.ask();
  s.result();
  queue.removeMessage(a);
  s.resolve();
  assert.equal(s.states.at(-1), "idle");
});
void test("legacy Stop restores only the current edited queue", async (t) => {
  const key = "review:memory",
    s = await fakeStream(t, key);
  await stream.sendStream("owner", key, "before", false, "before");
  await stream.sendStream("owner", key, "removed", false, "removed");
  const [a, b] = queue.waitingRows(key) ?? [];
  await queue.editMessage(a.id, "after", 1);
  queue.removeMessage(b.id);
  assert.deepEqual((await s.interrupt())?.dropped, ["after"]);
});
void test("request resolution pumps the edited legacy content", async (t) => {
  const key = "review:edit-pump",
    s = await fakeStream(t, key);
  await s.legacy("before");
  await s.add(randomUUID());
  s.ask();
  s.result();
  const [a] = queue.waitingRows(key) ?? [];
  await queue.editMessage(a.id, "after", 1);
  s.resolve();
  assert.deepEqual(s.sent, ["running", "after"]);
});
void test("an upload held only in memory cannot be edited", async (t) => {
  const key = "review:memory-file";
  await fakeStream(t, key);
  await stream.sendStream("owner", key, "file", false, "file", [
    { name: "note", kind: "text" },
  ]);
  const [a] = queue.waitingRows(key) ?? [];
  await assert.rejects(queue.editMessage(a.id, "change", 1), { status: 409 });
});
void test("returning the running text to the composer removes its tracked row", async (t) => {
  const key = "review:return",
    s = await fakeStream(t, key),
    a = randomUUID();
  s.result();
  await s.add(a);
  const stop = await s.interrupt();
  assert.ok(stop);
  s.result();
  assert.equal(stream.streamRestoreText(key, stop, a), a);
  assert.equal(row(a)?.state, "removed");
  assert.equal(row(a)?.text, "");
});
void test("an image alone emits no blank text block", async (t) => {
  const key = "review:blank",
    s = await fakeStream(t, key);
  const id = randomUUID();
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "   ",
    [{ name: "a.gif", data: Buffer.from("GIF89a").toString("base64") }],
    () => {},
    { id },
  );
  const delivered = nextDelivery(t, id);
  s.result();
  await delivered;
  const blocks = s.sent[1];
  assert.ok(Array.isArray(blocks));
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["image"],
  );
});

void test("a review lock does not strand a message admitted before the lock", async (t) => {
  const { holdReviewLocks } =
    await import("../../services/orchestration/pr-review-session.js");
  const s = await fakeStream(t, "review:already-admitted"),
    id = randomUUID();
  await s.add(id);
  await holdReviewLocks("owner", () => {
    s.result();
    return Promise.resolve();
  });
  assert.deepEqual(s.sent, ["running", id]);
  assert.equal(row(id)?.state, "sending");
});

void test("closing a background request does not publish a turn end", async (t) => {
  const s = await fakeStream(t, "review:background");
  s.result();
  s.ask();
  const before = s.states.length;
  s.resolve();
  assert.deepEqual(s.states.slice(before), []);
});

void test("a deferred idle is published once when the last queued row disappears", async (t) => {
  const s = await fakeStream(t, "review:deferred-idle"),
    id = randomUUID();
  await s.add(id);
  s.ask();
  s.result();
  queue.removeMessage(id);
  s.resolve();
  s.ask();
  s.resolve();
  assert.equal(s.states.filter((state) => state === "idle").length, 1);
});

for (const phase of ["stop", "result"]) {
  void test(
    "a failed read at " + phase + " holds stored rows at turn end",
    async (t) => {
      const s = await fakeStream(t, "review:hold-read-" + phase),
        id = randomUUID();
      await s.add(id);
      const records = store.messageQueue().records;
      assert.ok(records);
      const read = t.mock.method(records, "waiting", () => {
        throw new Error("read");
      });
      try {
        if (phase === "stop") {
          assert.ok(await s.interrupt());
          read.mock.restore();
        }
        s.result();
      } finally {
        read.mock.restore();
      }
      assert.deepEqual(s.sent, ["running"]);
      assert.equal(row(id)?.state, "held");
      assert.equal(s.status().queued, 0);
    },
  );
}
void test("a failed hold after a Stop read error retries before another pump", async (t) => {
  const s = await fakeStream(t, "review:retry-read"),
    id = randomUUID();
  await s.add(id);
  const records = store.messageQueue().records;
  assert.ok(records);
  const read = t.mock.method(records, "waiting", () => {
    throw new Error("read");
  });
  const restore = rejectUpdates(t, "NEW.state='held'");
  try {
    await s.interrupt();
    s.result();
  } finally {
    read.mock.restore();
    restore();
  }
  s.ask();
  s.resolve();
  assert.deepEqual(s.sent, ["running"]);
  assert.equal(row(id)?.state, "held");
});

void test("a failed waiting read advances cached text and holds only the stored ID row", async (t) => {
  const s = await fakeStream(t, "review:mixed-read"),
    id = randomUUID();
  await s.add(id);
  await s.legacy("cached");
  const records = store.messageQueue().records;
  assert.ok(records);
  const read = t.mock.method(records, "waiting", () => {
    throw new Error("read");
  });
  try {
    s.result();
  } finally {
    read.mock.restore();
  }
  assert.deepEqual(s.sent, ["running", "cached"]);
  assert.equal(row(id)?.state, "held");
  s.result();
  assert.deepEqual(s.sent, ["running", "cached"]);
});

void test("a new Add cannot release an unread Stop batch during its hold retry", async (t) => {
  const s = await fakeStream(t, "review:retry-add"),
    old = randomUUID(),
    fresh = randomUUID();
  await s.add(old);
  const records = store.messageQueue().records;
  assert.ok(records);
  const read = t.mock.method(records, "waiting", () => {
    throw new Error("read");
  });
  const restore = rejectUpdates(t, "NEW.state='held'");
  try {
    await s.interrupt();
    s.result();
  } finally {
    read.mock.restore();
    restore();
  }
  await s.add(fresh);
  s.result();
  assert.deepEqual(s.sent, ["running", fresh]);
  assert.equal(row(old)?.state, "held");
});

void test("a failed pump read still records the result of the completed turn", async (t) => {
  const s = await fakeStream(t, "review:handoff-read"),
    a = randomUUID(),
    b = randomUUID();
  await s.add(a);
  s.result();
  await s.add(b);
  const records = store.messageQueue().records;
  assert.ok(records);
  const waiting = records.waiting.bind(records);
  let calls = 0;
  const read = t.mock.method(records, "waiting", (key: string) => {
    if (++calls > 1) throw new Error("read");
    return waiting(key);
  });
  try {
    s.result();
  } finally {
    read.mock.restore();
  }
  assert.equal(row(a)?.state, "delivered");
  assert.equal(row(b)?.state, "held");
});

void test("a pump read failure preserves the cached handoff", async (t) => {
  const key = "review:handoff-cached",
    s = await fakeStream(t, key),
    id = randomUUID();
  await s.legacy("cached");
  await s.add(id);
  const records = store.messageQueue().records;
  assert.ok(records);
  const waiting = records.waiting.bind(records);
  let calls = 0;
  const read = t.mock.method(records, "waiting", (session: string) => {
    if (++calls > 1) throw new Error("read");
    return waiting(session);
  });
  try {
    s.result();
  } finally {
    read.mock.restore();
  }
  assert.deepEqual(s.sent, ["running", "cached"]);
  assert.equal(row(id)?.state, "held");
});

void test("a read failure gives earlier held rows and newly held rows one release ID", async (t) => {
  const key = "review:shared-release",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID(),
    old = randomUUID();
  await s.add(a);
  await s.add(b);
  queue.holdMessages("owner", key, old, false);
  await queue.sendNow(b, 2);
  assert.equal(row(a)?.state, "held");
  assert.equal(row(b)?.state, "waiting");
  queue.holdUnreadQueue(key, []);
  const next = row(b)?.hold_id;
  assert.equal(typeof next, "string");
  assert.equal(row(a)?.hold_id, next);
  await assert.rejects(queue.release(key, old), /hold-changed/);
  await queue.release(key, String(next));
  assert.equal(row(a)?.state, "waiting");
  assert.equal(row(b)?.state, "waiting");
});

void test("an Add before the interrupted turn ends is outside the unread Stop batch", async (t) => {
  const s = await fakeStream(t, "review:stop-before-add"),
    old = randomUUID(),
    fresh = randomUUID();
  await s.add(old);
  const records = store.messageQueue().records;
  assert.ok(records);
  const read = t.mock.method(records, "waiting", () => {
    throw new Error("read");
  });
  try {
    await s.interrupt();
  } finally {
    read.mock.restore();
  }
  await s.add(fresh);
  s.result();
  assert.deepEqual(s.sent, ["running", fresh]);
});

for (const action of ["sendNow", "release"]) {
  void test(
    action + " retries an unread hold before accepting a stale command",
    async (t) => {
      const key = "review:pending-" + action,
        s = await fakeStream(t, key),
        id = randomUUID();
      await s.add(id);
      const restore = rejectUpdates(t, "NEW.state='held'");
      queue.holdUnreadQueue(key, []);
      restore();
      if (action === "sendNow")
        await assert.rejects(queue.sendNow(id, 1), /row-changed/);
      else
        await assert.rejects(queue.release(key, randomUUID()), /hold-changed/);
      assert.equal(row(id)?.state, "held");
      assert.deepEqual(s.sent, ["running"]);
    },
  );
}

void test("Stop holds an upload that arrived before the receipt", async (t) => {
  const key = "chat:upload",
    s = await fakeStream(t, key);
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    h = randomUUID();
  await s.add(a);
  await s.add(b);
  let enter!: () => void, resume!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const write = fsp.link;
  t.mock.method(fsp, "link", async (...args: Parameters<typeof write>) => {
    if (typeof args[1] === "string" && args[1].endsWith("-saving.gif")) {
      enter();
      await ready;
    }
    return write(...args);
  });
  const uploadId = randomUUID().replaceAll("-", "");
  const dir = env.dispatchDir + "/chat-uploads";
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(dir + "/" + uploadId, "GIF89a");
  const saving = input.streamSendInput(
    { ownerId: "owner", sessionId: key, provider: "claude", root: env.root },
    c,
    [{ name: "saving.gif", uploadId }],
    () => {},
    { id: c },
  );
  await entered;
  s.hold(h);
  resume();
  assert.equal(await saving, "held");
  s.result();
  for (const id of [a, b, c]) {
    assert.equal(row(id)?.state, "held");
    assert.equal(row(id)?.hold_id, h);
  }
  assert.deepEqual(s.sent, ["running"]);
  await queue.release(key, h);
  s.result();
  const delivered = nextDelivery(t, c);
  s.result();
  await delivered;
  assert.deepEqual(s.sent.slice(0, 3), ["running", a, b]);
  assert.equal(s.sent.length, 4);
  assert.equal(row(c)?.state, "sending");
});

void test("visible held rows survive a legacy send and share a release id after retry", async (t) => {
  const key = "chat:legacy",
    s = await fakeStream(t, key),
    a = randomUUID();
  await s.add(a);
  s.hold(randomUUID());
  s.result();
  await s.legacy("next");
  await s.legacy("queued");
  const id = queue.sessionRows(key).find((r) => r.text === "queued")?.id;
  assert.ok(id);
  const restore = rejectUpdates(t, "NEW.state='held'");
  queue.settleMessages(key, [id], true);
  restore();
  assert.equal(s.status().unsent, null);
  assert.equal(row(a)?.state, "held");
  assert.equal(row(id)?.state, "held");
  assert.ok(row(id)?.hold_id);
  assert.equal(row(a)?.hold_id, row(id)?.hold_id);
});

for (const automatic of [false, true]) {
  void test(
    "receipt failure interrupts the " +
      (automatic ? "automatic" : "running") +
      " turn",
    async (t) => {
      const key = "chat:cancel-" + String(automatic),
        s = await fakeStream(t, key);
      if (automatic) {
        s.result();
        s.frame({
          type: "stream_event",
          parent_tool_use_id: null,
          event: { type: "message_start", message: { id: "auto" } },
        });
      }
      const records = store.messageQueue().records;
      assert.ok(records);
      const error = new Error("receipt failed");
      const save = t.mock.method(records, "save", () => {
        throw error;
      });
      try {
        assert.throws(
          () => s.hold(randomUUID()),
          (err: unknown) => err === error,
        );
        assert.equal(s.interrupts.length, 1);
      } finally {
        save.mock.restore();
      }
    },
  );
}

void test("Stop cancels an effort turn even while the boot sweep fails", async (t) => {
  const key = "chat:effort",
    s = await fakeStream(t, key);
  s.result();
  queue.addMessage({
    id: randomUUID(),
    ownerId: "review",
    sessionId: "review:old",
    state: "waiting",
    system: false,
    files: [],
    text: "old",
  });
  db.exec(
    "CREATE TRIGGER reject_sweep BEFORE DELETE ON queued_messages BEGIN SELECT RAISE(ABORT,'delete failed'); END",
  );
  try {
    queue.sweepQueue();
    await stream.setStreamModel("owner", key, { effort: "high" });
    assert.deepEqual(s.sent, ["running", "/effort high"]);
    assert.throws(() => s.hold(randomUUID()), /delete failed/);
    assert.equal(s.interrupts.length, 1);
  } finally {
    db.exec("DROP TRIGGER reject_sweep");
    queue.sessionRows(key);
  }
});

function lateMessage(key: string, arrival: number) {
  const id = randomUUID();
  queue.enqueueMessage(
    {
      ownerId: "owner",
      sessionId: key,
      id,
      text: "late",
      files: [],
      system: false,
      state: "waiting",
    },
    arrival,
  );
  return id;
}

function rejectReceipt() {
  db.exec(
    "CREATE TRIGGER reject_receipt BEFORE INSERT ON queued_messages WHEN NEW.system=1 BEGIN SELECT RAISE(ABORT,'receipt failed'); END",
  );
  return () => db.exec("DROP TRIGGER reject_receipt");
}

for (const command of ["sendNow", "release"]) {
  void test(command + " cannot pass a Stop during preparation", async (t) => {
    let enter!: () => void, resume!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const key = "chat:prepare-" + command;
    const s = await fakeStream(t, key, false, () => {
      enter();
      return ready;
    });
    const f = randomUUID(),
      a = randomUUID(),
      b = randomUUID(),
      h = randomUUID(),
      prior = randomUUID();
    await s.add(f);
    queue.failQueue(key, f, "not-sent");
    const failed = row(f);
    await s.add(a);
    await s.add(b);
    if (command === "release") queue.holdMessages("owner", key, prior, false);
    const pending =
      command === "sendNow" ? queue.sendNow(f, 2) : queue.release(key, prior);
    await entered;
    if (command === "release") {
      const restore = rejectReceipt();
      try {
        assert.throws(
          () => queue.holdMessages("owner", key, h, false),
          /receipt failed/,
        );
      } finally {
        restore();
      }
    } else s.hold(h);
    resume();
    await assert.rejects(pending, /hold-changed/);
    for (const id of [a, b]) {
      assert.equal(row(id)?.state, "held");
      assert.equal(row(id)?.hold_id, command === "release" ? prior : h);
    }
    assert.deepEqual(row(f), failed);
    assert.deepEqual(s.sent, ["running"]);
  });
}

void test("sendNow returns delivered when a waiting row is answered before Stop during preparation", async (t) => {
  let enter!: () => void, resume!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const s = await fakeStream(t, "chat:sent-before-stop", false, () => {
    enter();
    return ready;
  });
  const id = randomUUID();
  assert.equal(await s.add(id), "waiting");
  const pending = queue.sendNow(id, 1);
  await entered;
  s.result();
  s.frame({
    type: "stream_event",
    event: { type: "message_start", message: { id: "answer" } },
  });
  assert.equal(row(id)?.state, "delivered");
  assert.equal(s.hold(randomUUID()).stopped, true);
  resume();
  assert.equal(await pending, "delivered");
  assert.deepEqual(s.sent, ["running", id]);
});

void test("a failed Stop receipt still holds a late send", async (t) => {
  const key = "chat:receipt-late",
    s = await fakeStream(t, key),
    a = randomUUID(),
    h = randomUUID();
  await s.add(a);
  const arrival = queue.stopCount();
  const restore = rejectReceipt();
  try {
    assert.throws(() => s.hold(h), /receipt failed/);
  } finally {
    restore();
  }
  const c = lateMessage(key, arrival);
  for (const id of [a, c]) {
    assert.equal(row(id)?.state, "held");
    assert.equal(row(id)?.hold_id, h);
  }
  s.result();
  assert.deepEqual(s.sent, ["running"]);
});

void test("a conflicting Stop id leaves the running turn alone", async (t) => {
  const key = "chat:conflict",
    s = await fakeStream(t, key),
    id = randomUUID();
  await s.add(id);
  const before = queue.stopCount();
  assert.throws(() => s.hold(id), /id-conflict/);
  assert.equal(s.interrupts.length, 0);
  assert.equal(queue.stopCount(), before);
  s.result();
  assert.deepEqual(s.sent, ["running", id]);
});

void test("listing reviews retries a failed missing review delete", async () => {
  const { getReview, listReviews } =
    await import("../../services/orchestration/pr-review-session.js");
  const id = "one__retry__2",
    receipt = randomUUID();
  const dir = env.dispatchDir + "/reviews/" + id;
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(dir + "/session.json", JSON.stringify({ id }));
  await getReview(id);
  queue.holdMessages(id, "review:" + id, receipt, false);
  await fsp.unlink(dir + "/session.json");
  db.exec(
    "CREATE TRIGGER reject_delete BEFORE DELETE ON queued_messages BEGIN SELECT RAISE(ABORT,'delete failed'); END",
  );
  try {
    await assert.rejects(getReview(id), /not-found/);
    assert.ok(row(receipt));
  } finally {
    db.exec("DROP TRIGGER reject_delete");
  }
  await listReviews();
  assert.equal(row(receipt), undefined);
});

void test("a late send reunites rows held under another id", async (t) => {
  const key = "chat:reunite",
    s = await fakeStream(t, key),
    a = randomUUID(),
    b = randomUUID(),
    h = randomUUID();
  await s.add(a);
  const arrival = queue.stopCount();
  s.hold(h);
  queue.addMessage({
    id: b,
    ownerId: "owner",
    sessionId: key,
    text: "second",
    files: [],
    state: "waiting",
    system: false,
    clearHeld: false,
  });
  queue.settleMessages(key, [b], true);
  assert.ok(row(b)?.hold_id);
  assert.notEqual(row(b)?.hold_id, h);
  const c = lateMessage(key, arrival);
  for (const id of [a, b, c]) {
    assert.equal(row(id)?.state, "held");
    assert.equal(row(id)?.hold_id, h);
  }
});

test("a queued image goes by worktree path even after staging expires", async (t) => {
  const key = "review:large-image";
  const s = await fakeStream(t, key);
  const id = randomUUID();
  const uploadId = randomUUID().replaceAll("-", "");
  const dir = env.dispatchDir + "/chat-uploads";
  await fsp.mkdir(dir, { recursive: true });
  const bytes = Buffer.alloc(10 * 1024 * 1024);
  bytes.write("GIF89a");
  await fsp.writeFile(dir + "/" + uploadId, bytes);
  const other = randomUUID().replaceAll("-", "");
  await fsp.writeFile(dir + "/" + other, bytes);
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "read",
    [
      { name: "queued.gif", uploadId },
      { name: "another.gif", uploadId: other },
    ],
    () => {},
    { id },
  );
  await fsp.unlink(dir + "/" + uploadId);
  await fsp.unlink(dir + "/" + other);
  const delivered = nextDelivery(t, id);
  s.result();
  assert.equal(row(id)?.state, "waiting");
  await delivered;
  assert.equal(row(id)?.state, "sending");
  assert.match(
    JSON.stringify(s.sent[1]),
    /dispatch-uploads.*queued.gif.*another.gif/,
  );
  s.result();
});

test("F1 removing the head during an async read delivers only the next row", async (t) => {
  const key = "review:remove-reading";
  const s = await fakeStream(t, key);
  const id = randomUUID();
  const tail = randomUUID();
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "read",
    [{ name: "remove.txt", data: "SGk=" }],
    () => {},
    { id },
  );
  await s.add(tail);
  const delivered = nextDelivery(t, tail);
  s.result();
  queue.removeMessage(id);
  await delivered;
  assert.equal(row(id)?.state, "removed");
  assert.deepEqual(s.sent, ["running", tail]);
  s.result();
});

test("F1 direct sends wait for file validation and Stop can withdraw the unread head", async (t) => {
  const key = "review:stop-reading";
  const s = await fakeStream(t, key);
  const id = randomUUID();
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "withdraw",
    [{ name: "note.txt", data: "SGk=" }],
    () => {},
    { id },
  );
  s.result();
  assert.equal(await s.legacy("later"), "queued");
  const stopped = await s.interrupt();
  assert.ok(stopped?.dropped.includes("withdraw"));
  assert.equal(row(id)?.state, "removed");
  const tail = randomUUID();
  const delivered = nextDelivery(t, tail);
  await s.add(tail);
  await delivered;
  assert.deepEqual(s.sent, ["running", tail]);
  s.result();
});

for (const scenario of ["G3 avoids idle", "G4 records completion"]) {
  test(scenario + " before reading the next file", async (t) => {
    const key = "review:" + scenario.slice(0, 2);
    const s = await fakeStream(t, key);
    const previous = randomUUID(),
      id = randomUUID();
    await s.add(previous);
    s.result();
    await input.streamSendInput(
      { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
      "read",
      [{ name: "next.txt", data: "SGk=" }],
      () => {},
      { id },
    );
    const sent = nextDelivery(t, id);
    s.states.length = 0;
    s.result();
    const states = s.states.slice();
    const state = row(previous)?.state;
    await sent;
    s.result();
    if (scenario.startsWith("G3")) assert.ok(!states.includes("idle"));
    else assert.equal(state, "delivered");
  });
}

test("G5 a system message survives a failed read while the user tail stays held", async (t) => {
  const key = "review:missing-system";
  const s = await fakeStream(t, key);
  const id = randomUUID(),
    tail = randomUUID();
  await input.streamSendInput(
    { provider: "claude", ownerId: "owner", root: env.root, sessionId: key },
    "read",
    [{ name: "missing.txt", data: "SGk=" }],
    () => {},
    { id },
  );
  await s.add(tail);
  const file = db
    .prepare("SELECT path FROM chat_attachments WHERE session_id=?")
    .get(key);
  if (typeof file?.path !== "string") assert.fail("missing path");
  await fsp.unlink(file.path);
  const failed = nextDelivery(t, id);
  s.result();
  assert.equal(await s.system(), "queued");
  await failed;
  assert.equal(row(tail)?.state, "held");
  assert.deepEqual(s.sent, ["running", "Continue"]);
  s.result();
});
