import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { isolateEnv } from "../test-support/fixtures.js";
import {
  holdTestQuestion,
  holdTestPermission,
} from "../test-support/held-question.js";
import type {
  SupervisorState,
  SupervisorStateReason,
} from "../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { resolveBinaryPath } = await import("../shared/binary/index.js");
const { stopPollers } = await import("../adapters/poller.js");
const express = (await import("express")).default;
const { apiRouter } = await import("./index.js");
const { sessionTools } =
  await import("../services/orchestration/session-input.js");
const { sendConfirmed } =
  await import("../services/orchestration/supervisor-send.js");
const { SBX, setupSupervisedBoard, startSupervised, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

const FAST = { readyMs: 2_000, settleMs: 300, confirmMs: 1_500, pollMs: 100 };

await setupSupervisedBoard();
sessionTools.send = (card, session, text, kind) =>
  sendConfirmed(card, session, text, kind, FAST);

const app = express();
app.use("/api", express.json(), apiRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  server.close();
  stopPollers();
  await stopSupervisedTmux();
  env.cleanup();
});

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

async function call(route: string, body?: unknown): Promise<Reply> {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

const start = (title: string, opts: Record<string, unknown> = {}) =>
  startSupervised({
    tmpRoot: env.root,
    title,
    ...opts,
    scenario: { logAllKeys: true, ...(opts.scenario as object) },
  });

type Supervised = Awaited<ReturnType<typeof start>>;

async function setState(
  s: Supervised,
  state: SupervisorState,
  reason?: SupervisorStateReason,
): Promise<void> {
  await store.setSessionStateIfSession(
    s.card().id,
    s.session().id,
    state,
    reason,
  );
}

async function refused(
  s: Supervised,
  route: string,
  body: unknown,
  status: number,
  error: string,
): Promise<void> {
  const keys = s.keys().length;
  const before = s.session();
  const reply = await call(route, body);
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.body.error, error, route);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s.keys().length, keys, `${route} sent a key`);
  assert.equal(s.session().state, before.state);
  assert.equal(s.session().stateReason, before.stateReason);
}

const KEYLESS: SupervisorState[] = [
  "permission_prompt",
  "usage_limit_dialog",
  "usage_limit_wait",
  "shell_prompt",
  "paused",
  "released",
];

void test(
  "the inline reply answers confirmed when the transcript holds the line",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-ok");
    const reply = await call(`/sessions/${s.card().id}/input`, {
      text: "use the second option",
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body, { result: "confirmed" });
    assert.deepEqual(s.userTexts(), ["use the second option"]);
  },
);

void test(
  "the inline reply answers unconfirmed when the line never reaches the transcript",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-lost", {
      scenario: { transcriptPath: path.join(env.root, "elsewhere.jsonl") },
    });
    const reply = await call(`/sessions/${s.card().id}/input`, {
      text: "hello",
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { result: "unconfirmed" });
    assert.deepEqual(s.userTexts(), []);
    const sends = s.actions().filter((e) => e.data.action === "send");
    assert.deepEqual(
      sends.map((e) => [e.data.kind, e.data.result]),
      [["user_input", "unconfirmed"]],
    );
  },
);

void test(
  "the inline reply is refused in keyless states including a released session with a live agent and for a bad text",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-refused");
    const route = `/sessions/${s.card().id}/input`;
    for (const state of KEYLESS) {
      await setState(s, state);
      const error =
        state === "released" ? "resume-refused" : "session-state-refused";
      await refused(s, route, { text: "x" }, 409, error);
    }
    await setState(s, "working");
    for (const text of ["", "   ", "! rm", "#note", "&x", "@file"]) {
      await refused(s, route, { text }, 400, "invalid-text");
    }
    await refused(s, route, { text: "/nosuch" }, 400, "command-unsupported");
    await refused(s, route, { text: "x", extra: 1 }, 400, "unknown-field");
    assert.deepEqual(s.userTexts(), []);
  },
);

void test(
  "the inline reply is refused for a card with the paused mark",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-paused-mark");
    await store.markCardPaused(s.card().id, s.session().id, {
      at: "2026-10-13T00:00:00.000Z",
      by: "user",
      sessionId: s.session().id,
      pids: [101],
    });
    await refused(
      s,
      `/sessions/${s.card().id}/input`,
      { text: "x" },
      409,
      "session-state-refused",
    );
    assert.deepEqual(s.userTexts(), []);
  },
);

void test(
  "the inline reply reaches a loop that stopped on budget or usage",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-stopped");
    const route = `/sessions/${s.card().id}/input`;
    let n = 0;
    for (const reason of ["budget", "usage_stop"] as const) {
      await setState(s, "needs_input", reason);
      const reply = await call(route, { text: `answer ${++n}` });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body, { result: "confirmed" });
    }
    assert.deepEqual(s.userTexts(), ["answer 1", "answer 2"]);
  },
);

void test("a card with no live session is 409 and an unknown card is 404", async () => {
  const card = await store.createLocalCard(SBX, "no session", "");
  const reply = await call(`/sessions/${card.id}/input`, { text: "x" });
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "no-live-session");
  const gone = await call(`/sessions/NO-SUCH-1/input`, { text: "x" });
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error, "unknown-card");
});

void test(
  "a second reply on the same card while one runs is 409 session-busy",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-busy");
    const route = `/sessions/${s.card().id}/input`;
    const replies = await Promise.all([
      call(route, { text: "first answer" }),
      call(route, { text: "second answer" }),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      replies.find((r) => r.status === 409)?.body.error,
      "session-busy",
    );
  },
);

void test(
  "a held question refuses a typed reply with 409 and no key",
  { skip: !hasTmux },
  async (t) => {
    const s = await start("input-question");
    const held = await holdTestQuestion(t, s.card().id, s.session().id);
    await refused(
      s,
      `/sessions/${s.card().id}/input`,
      { text: "hello" },
      409,
      "session-state-refused",
    );
    await held.end();
  },
);

void test("a held permission refuses a typed reply with 409 and no key", async (t) => {
  const card = await store.createLocalCard(SBX, "input-permission", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-input-permission",
    branch: "input-permission",
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  const held = await holdTestPermission(t, card.id, sessionId);
  const send = t.mock.method(
    sessionTools,
    "send",
    (): ReturnType<typeof sessionTools.send> => Promise.resolve("confirmed"),
  );
  const reply = await call(`/sessions/${card.id}/input`, { text: "yes" });
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "session-state-refused");
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(held.replies, []);
});

void test("GET /commands lists the commands of a card, or answers a 404", async () => {
  const gone = await fetch(`${base}/sessions/NO-SUCH/commands`);
  const body = (await gone.json()) as { error: string };
  assert.deepEqual([gone.status, body.error], [404, "unknown-card"]);
});

void test(
  "GET /commands answers the built-in commands for a card with a session",
  { skip: !hasTmux },
  async () => {
    const s = await start("commands");
    const res = await fetch(`${base}/sessions/${s.card().id}/commands`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { commands: { name: string }[] };
    assert.ok(body.commands.some((c) => c.name === "clear"));
  },
);

const queue = await import("../modules/chat-queue/index.js");
const input = await import("../services/orchestration/session-input.js");
const { BOARD_DB_PATH } = await import("../store/board-db.js");

function queueReader(t: TestContext) {
  const db = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
  t.after(() => db.close());
  const row = db.prepare("SELECT * FROM queued_messages WHERE id=?");
  return (id: string) => row.get(id);
}

function sessionPost(cardId: string) {
  return async (route: "input" | "stream/interrupt", body: unknown) => {
    const res = await fetch(`${base}/sessions/${cardId}/${route}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify(body),
    });
    const data: unknown = await res.json();
    return { status: res.status, body: data };
  };
}

void test("card sends and Stops refuse a stale session before changing the queue", async (t) => {
  const row = queueReader(t);
  const card = await store.createLocalCard(SBX, "switch", "");
  const sessionId = await store.mintHookChannel(card.id, randomUUID());
  assert.ok(sessionId);
  await store.setSessionRuntime(card.id, sessionId, "stream");
  const id = randomUUID(),
    held = randomUUID(),
    holdId = randomUUID(),
    other = randomUUID();
  queue.addMessage({
    id: held,
    ownerId: card.id,
    sessionId,
    text: "old",
    files: [],
    state: "waiting",
    system: false,
  });
  queue.holdMessages(card.id, sessionId, randomUUID(), false);
  const before = row(held);
  const getCard = store.getCard.bind(store);
  const switchAtLock = t.mock.method(store, "getCard", (key: string) =>
    key === card.id && input.cardInputBusy()
      ? { ...card, activeSessionId: other }
      : getCard(key),
  );
  const write = t.mock.method(
    sessionTools,
    "sendStream",
    (): ReturnType<typeof sessionTools.sendStream> => Promise.resolve("sent"),
  );
  const post = sessionPost(card.id);
  const refused = { status: 409, body: { error: "session-changed" } };
  assert.deepEqual(
    await post("input", { sessionId: other, id: held, text: "repeat" }),
    refused,
  );
  for (const target of [other, sessionId]) {
    assert.deepEqual(
      await post("input", { sessionId: target, id, text: "new" }),
      refused,
    );
    assert.deepEqual(
      await post("input", { sessionId: target, text: "legacy" }),
      refused,
    );
    const staleStop = async () => {
      assert.deepEqual(
        await post("stream/interrupt", { sessionId: target, holdId }),
        refused,
      );
    };
    if (target === sessionId) await input.withCardBusy(card.id, staleStop);
    else await staleStop();
    assert.deepEqual(
      await post("stream/interrupt", { sessionId: target }),
      refused,
    );
    assert.equal(row(id), undefined);
    assert.equal(row(holdId), undefined);
    assert.deepEqual(row(held), before);
    assert.equal(write.mock.callCount(), 0);
  }
  switchAtLock.mock.restore();
  assert.deepEqual(
    await post("input", { sessionId, id: held, text: "repeat" }),
    { status: 200, body: { result: "held" } },
  );
  assert.deepEqual(await post("stream/interrupt", { sessionId, holdId }), {
    status: 200,
    body: { stopped: false, restoreText: null },
  });
  assert.equal(row(held)?.hold_id, holdId);
  assert.equal(row(holdId)?.system, 1);
});

void test("a stored retry answers before a session or runtime change can refuse or type it", async (t) => {
  const card = await store.createLocalCard(SBX, "retry", "");
  const sessionId = await store.mintHookChannel(card.id, randomUUID());
  assert.ok(sessionId);
  await store.setSessionRuntime(card.id, sessionId, "stream");
  const id = randomUUID();
  const other = randomUUID();
  const post = sessionPost(card.id);
  const body = { id, sessionId, text: "retry" };
  queue.addMessage({
    ...body,
    ownerId: card.id,
    files: [],
    state: "waiting",
    system: false,
  });
  const original = store.getCard(card.id);
  const session = original?.sessions?.find((s) => s.id === sessionId);
  assert.ok(original && session);
  const getCard = store.getCard.bind(store);
  let terminal = false;
  let activeSessionId: string = other;
  t.mock.method(store, "getCard", (key: string) => {
    if (key !== card.id) return getCard(key);
    const active: typeof session = terminal
      ? {
          ...session,
          id: activeSessionId,
          runtime: undefined,
          tmuxSession: "pane",
        }
      : { ...session, id: activeSessionId };
    return {
      ...original,
      activeSessionId,
      sessions:
        activeSessionId === other && !terminal ? [session, active] : [active],
    };
  });
  const row = queueReader(t);
  const before = row(id);
  assert.deepEqual(await post("input", body), {
    status: 200,
    body: { result: "waiting" },
  });
  assert.deepEqual(row(id), before);
  queue.holdMessages(card.id, sessionId, randomUUID(), false);
  const held = row(id);
  terminal = true;
  assert.deepEqual(await post("input", body), {
    status: 200,
    body: { result: "held" },
  });
  assert.deepEqual(await post("input", { ...body, id: randomUUID() }), {
    status: 409,
    body: { error: "session-changed" },
  });
  activeSessionId = sessionId;
  assert.deepEqual(await post("input", body), {
    status: 200,
    body: { result: "held" },
  });
  assert.deepEqual(row(id), held);
});

void test("a busy card accepts Stop with holdId and a repeat returns the receipt", async (t) => {
  const row = queueReader(t);
  const card = await store.createLocalCard(SBX, "busy", "");
  const sessionId = await store.mintHookChannel(card.id, randomUUID());
  assert.ok(sessionId);
  await store.setSessionRuntime(card.id, sessionId, "stream");
  const holdId = randomUUID();
  const add = () => {
    const id = randomUUID();
    queue.addMessage({
      id,
      ownerId: card.id,
      sessionId,
      text: "queued",
      files: [],
      state: "waiting",
      system: false,
      clearHeld: false,
    });
    return id;
  };
  const first = add();
  const post = sessionPost(card.id);
  const stop = () => post("stream/interrupt", { sessionId, holdId });
  await input.withCardBusy(card.id, async () => {
    const result = await stop();
    assert.deepEqual(result, {
      status: 200,
      body: { stopped: false, restoreText: null },
    });
    assert.equal(row(first)?.state, "held");
    assert.equal(row(first)?.hold_id, holdId);
    assert.equal(row(holdId)?.reason, "false");
    const later = add();
    assert.deepEqual(await stop(), result);
    assert.equal(row(later)?.state, "waiting");
  });
});

void test("all input routes accept only steer and queue delivery", async () => {
  const { inputBodySchema } = await import("./session-input.route.js");
  for (const delivery of ["steer", "queue"]) {
    const body = { text: "focus", delivery };
    assert.deepEqual(inputBodySchema.parse(body), body);
  }
  assert.equal(
    inputBodySchema.safeParse({ text: "x", delivery: "now" }).success,
    false,
  );
});

for (const kind of ["card", "review"]) {
  void test(
    kind + " receipt remains pending throughout upload validation",
    async (t) => {
      const fs = (await import("node:fs/promises")).default;
      const { UploadsRefusedError } =
        await import("../services/infra/session-uploads.js");
      const id = randomUUID();
      const root = await fs.mkdtemp(path.join(env.root, "receipt-"));
      let route: string;
      if (kind === "review") {
        const review = "acme__receipt__12";
        const dir = path.join(env.dispatchDir, "reviews", review);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
          path.join(dir, "session.json"),
          JSON.stringify({
            id: review,
            runtime: "stream",
            state: "live",
            worktreePath: root,
          }),
        );
        route = "/pr-reviews/" + review + "/input";
      } else {
        const card = await store.createLocalCard(SBX, "receipt", "");
        const key = await store.mintHookChannel(card.id, randomUUID());
        assert.ok(key);
        await store.setSessionRuntime(card.id, key, "stream");
        const getCard = store.getCard.bind(store);
        t.mock.method(store, "getCard", (key: string) => {
          const current = getCard(key);
          return current && key === card.id
            ? { ...current, workspacePath: root }
            : current;
        });
        route = "/sessions/" + card.id + "/input";
      }
      let enter!: () => void, release!: () => void;
      const saving = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const realpath = fs.realpath;
      t.mock.method(fs, "realpath", async (file: string) => {
        if (file !== root) return realpath(file);
        enter();
        await resume;
        throw new UploadsRefusedError("Cannot save files.");
      });
      const receipt = () =>
        fetch(base + "/queue/" + id, {
          headers: { "sec-fetch-site": "same-origin" },
        });
      const pending = call(route, {
        id,
        text: "hello",
        attachments: [{ name: "a.txt", data: "YQ==" }],
      });
      try {
        assert.equal(await Promise.race([saving, pending]), undefined);
        const response = await receipt();
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: "still-storing" });
      } finally {
        release();
        await pending;
      }
      assert.equal((await pending).body.error, "uploads-refused");
      assert.equal((await receipt()).status, 404);
    },
  );
}
