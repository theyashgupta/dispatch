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

async function fakeStream(t: TestContext, key: string, cold = false) {
  const stream = await import("../../services/orchestration/stream-session.js");
  const { getProvider } = await import("../providers/index.js");
  const adapter = getProvider("claude");
  let reject = false;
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
  stream.setStreamOwner("review", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => (cold ? gate : Promise.resolve(launch)),
    setModelChoice: done,
    setState: done,
    addCost: done,
    setContextMax: done,
  });
  t.after(() => stream.stopStream(key));
  if (!cold) await stream.startStream("owner", key, launch, "running");
  return {
    sent,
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
  const files = JSON.parse(String(row(id)?.files)) as {
    path: string;
    sha256: string;
  }[];
  assert.equal(files.length, 2);
  for (const file of files) assert.equal(file.sha256.length, 64);
  assert.ok(!String(row(id)?.files).includes(data));
  rmSync(files[0].path);
  s.result();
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
void test("automatic update refuses storage before launch", async (t) => {
  const { autoUpdateTick, updateTools } =
    await import("../updates/updates.service.js");
  const s = await fakeStream(t, "review:update"),
    id = randomUUID();
  let refusal: Promise<unknown> | undefined;
  const original = { ...updateTools };
  t.after(() => {
    Object.assign(updateTools, original);
  });
  Object.assign(updateTools, {
    settings: () => ({
      updateMode: "idle",
      installMode: "global",
      hasService: true,
    }),
    active: () => false,
    sessions: () => Promise.resolve([]),
    reviews: () => Promise.resolve([]),
    status: () =>
      Promise.resolve({
        current: "1.0.0",
        latest: "2.0.0",
        updateAvailable: true,
        installMode: "global",
      }),
    install: () => {
      refusal = assert.rejects(s.add(id), { code: "update-installing" });
      return Promise.resolve({ ok: false });
    },
  });
  await autoUpdateTick();
  assert.ok(refusal);
  await refusal;
  assert.equal(row(id), undefined);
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
void test("chat deletion removes its queue and receipts", async () => {
  const chats = await import("../chats/chat-stream.service.js");
  const id = randomUUID(),
    key = chats.chatKey(id),
    receipt = randomUUID(),
    now = new Date().toISOString();
  await chats.insertChat({
    id,
    folder: env.root,
    title: "test",
    scratch: false,
    state: "idle",
    turnLost: false,
    cost: 0,
    permissionMode: "ask",
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  queue.holdMessages(id, key, receipt, false);
  await chats.removeChat(id);
  assert.equal(row(receipt), undefined);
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
void test("system entries stay out of commands and counts", async (t) => {
  const key = "review:system",
    s = await fakeStream(t, key);
  await s.system();
  const current = queue.sessionRows(key).find((r) => r.state === "waiting");
  assert.ok(current);
  assert.equal(s.status().queued, 0);
  assert.ok(!queue.listQueue("owner").some((r) => r.id === current.id));
  assert.throws(() => queue.removeMessage(current.id), /row-gone/);
  await assert.rejects(queue.editMessage(current.id, "change", 1), /row-gone/);
  await assert.rejects(queue.sendNow(current.id, 1), /row-gone/);
  const h = randomUUID();
  s.hold(h);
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
  t.mock.method(input.sessionTools, "streamStatus", () => ({ requests: [{}] }));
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
