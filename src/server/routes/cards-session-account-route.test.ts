import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { Server } from "node:http";
import { isolateEnv } from "../test-support/fixtures.js";
import {
  BUSY_PANE,
  NO_STOP_LIMIT_PANE,
  installFakeTmux,
} from "../test-support/fake-tmux.js";
import { writeFakeClaudeStreamBin } from "../test-support/fake-claude-stream.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
writeFakeClaudeStreamBin(env.binDir);
const accounts = await import("../services/orchestration/claude-accounts.js");
const { setHooksRuntime } = await import("../shared/config/index.js");
const { recordTurnEvent } =
  await import("../services/orchestration/session-turn.js");
const { store } = await import("../store/board.store.js");
const { cardsRouter } = await import("./cards.route.js");
const { sessionInputRouter } = await import("./session-input.route.js");
const { cardLocked, cardLockTiming, withCardLock } =
  await import("../services/orchestration/card-lock.js");
const { sessionTools } =
  await import("../services/orchestration/session-input.js");
const stream = await import("../services/orchestration/stream-session.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });

const CANCELLED_PANE = fs.readFileSync(
  new URL(
    "../test-support/fixtures/panes/limit-cancelled.txt",
    import.meta.url,
  ),
  "utf8",
);

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_UNREGISTERED = "33333333-3333-4333-8333-333333333333";
await accounts.upsertAccount({
  id: ID_A,
  email: "a@example.com",
  orgId: "org-a",
  orgName: "Org A",
  subscriptionType: "pro",
  createdAt: "2026-09-02T00:00:00.000Z",
  lastLoginAt: "2026-09-02T00:00:00.000Z",
});
await accounts.materializeConfigDir(ID_A);
await store.load();

const app = express();
app.use("/api", express.json(), sessionInputRouter, cardsRouter);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const port = (server.address() as { port: number }).port;

async function post(id: string, body: unknown) {
  const res = await fetch(
    `http://127.0.0.1:${port}/api/cards/${id}/session/account`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

async function liveCard(title: string, pane?: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  if (pane !== undefined) {
    fs.writeFileSync(path.join(fake.state, `pane.dsp-${title}`), pane);
  }
  return created.id;
}

const sessionOf = (cardId: string) => store.getCard(cardId)?.sessions?.[0];

void test.beforeEach(() => fake.reset());
void test.after(async () => {
  server.close();
  await stream.stopAllStreams();
  env.cleanup();
});

void test("an unknown card or an unregistered account is 404 not-found", async () => {
  const card = await liveCard("sa-unknown");
  const noCard = await post("no-such-card", { accountId: ID_A });
  assert.equal(noCard.status, 404);
  assert.equal(noCard.body.error, "not-found");
  const noAccount = await post(card, { accountId: ID_UNREGISTERED });
  assert.equal(noAccount.status, 404);
  assert.equal(noAccount.body.error, "not-found");
  assert.equal(sessionOf(card)?.claudeAccountId, undefined);
});

void test("an unregistered account on a card that is busy is 404, not queued", async () => {
  const card = await liveCard("sa-locked-unknown");
  const res = await withCardLock(card, () =>
    post(card, { accountId: ID_UNREGISTERED }),
  );
  const { status, body } = res as Awaited<ReturnType<typeof post>>;
  assert.deepEqual([status, body], [404, { error: "not-found" }]);
  assert.equal(sessionOf(card)?.pendingClaudeAccountId, undefined);
  const known = await withCardLock(card, () => post(card, { accountId: ID_A }));
  assert.equal((known as Awaited<ReturnType<typeof post>>).status, 202);
});

void test("an unregistered account on a card with no live session is 404, not no-session", async () => {
  const bare = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "sa-bare-unknown",
    "",
  );
  const res = await post(bare.id, { accountId: ID_UNREGISTERED });
  assert.deepEqual([res.status, res.body], [404, { error: "not-found" }]);
});

void test("a malformed body is 400", async () => {
  const card = await liveCard("sa-bad");
  assert.equal((await post(card, {})).status, 400);
  assert.equal((await post(card, { accountId: "../etc" })).status, 400);
  assert.equal(
    (await post(card, { accountId: ID_A, sessionId: "" })).status,
    400,
  );
});

void test("an idle session moves with 200 moved, and the same account answers 200 same", async () => {
  const card = await liveCard("sa-moved");
  const moved = await post(card, { accountId: ID_A });
  assert.deepEqual([moved.status, moved.body], [200, { outcome: "moved" }]);
  assert.equal(sessionOf(card)?.claudeAccountId, ID_A);
  const same = await post(card, {
    accountId: ID_A,
    sessionId: sessionOf(card)?.id,
  });
  assert.deepEqual([same.status, same.body], [200, { outcome: "same" }]);
});

void test("a busy session is 202 queued with the pending field set and no move", async () => {
  const card = await liveCard("sa-busy", BUSY_PANE);
  const res = await post(card, { accountId: ID_A });
  assert.deepEqual([res.status, res.body], [202, { outcome: "queued" }]);
  assert.equal(sessionOf(card)?.pendingClaudeAccountId, ID_A);
  assert.equal(sessionOf(card)?.claudeAccountId, undefined);
});

void test("a legacy session, a card with no session and a session at a limit are 409 with the outcome code", async () => {
  const legacy = await liveCard("sa-legacy");
  fs.writeFileSync(path.join(fake.state, "legacy"), "");
  const l = await post(legacy, { accountId: ID_A });
  assert.deepEqual([l.status, l.body], [409, { error: "legacy" }]);

  const bare = await store.createLocalCard(DEFAULT_BOARD_KEY, "sa-bare", "");
  const n = await post(bare.id, { accountId: ID_A });
  assert.deepEqual([n.status, n.body], [409, { error: "no-session" }]);

  fake.reset();
  const limit = await liveCard("sa-limit", NO_STOP_LIMIT_PANE);
  const lim = await post(limit, { accountId: ID_A });
  assert.deepEqual([lim.status, lim.body], [409, { error: "limit-unknown" }]);
});

void test("an explicit sessionId the card does not have is 409 no-session and moves nothing", async () => {
  const card = await liveCard("sa-foreign-session");
  const res = await post(card, {
    accountId: ID_A,
    sessionId: "no-such-session",
  });
  assert.deepEqual([res.status, res.body], [409, { error: "no-session" }]);
  assert.equal(sessionOf(card)?.claudeAccountId, undefined);
  assert.equal(sessionOf(card)?.pendingClaudeAccountId, undefined);
});

void test("a session on the cancelled post-menu limit screen with a hook limit is 200 moved", async () => {
  const card = await liveCard("sa-cancelled", CANCELLED_PANE);
  recordTurnEvent(card, sessionOf(card)!.id, "StopFailure", "rate_limit");
  const res = await post(card, { accountId: ID_A });
  assert.deepEqual([res.status, res.body], [200, { outcome: "moved" }]);
  assert.equal(sessionOf(card)?.claudeAccountId, ID_A);
});

void test("a session whose tmux session is gone is 200 recorded on the new account, with one moved event", async () => {
  const card = await liveCard("sa-recorded");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-sa-recorded"), "");
  const res = await post(card, { accountId: ID_A });
  assert.deepEqual([res.status, res.body], [200, { outcome: "recorded" }]);
  assert.equal(sessionOf(card)?.claudeAccountId, ID_A);
  assert.equal(sessionOf(card)?.accountPinned, undefined);
  const events = store
    .listEvents(DEFAULT_BOARD_KEY, card, 50)
    .filter((e) => (e.type as string) === "account_moved");
  assert.equal(events.length, 1);
  const again = await post(card, { accountId: ID_A });
  assert.deepEqual([again.status, again.body], [200, { outcome: "same" }]);
});

void test("pin true pins the session on a move, a record and a queued change, and keeps the queued target", async () => {
  const moved = await liveCard("sa-pin-moved");
  assert.equal((await post(moved, { accountId: ID_A, pin: true })).status, 200);
  assert.equal(sessionOf(moved)?.accountPinned, true);

  const lost = await liveCard("sa-pin-recorded");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-sa-pin-recorded"), "");
  const rec = await post(lost, { accountId: ID_A, pin: true });
  assert.deepEqual(rec.body, { outcome: "recorded" });
  assert.equal(sessionOf(lost)?.accountPinned, true);

  const busy = await liveCard("sa-pin-busy", BUSY_PANE);
  const q = await post(busy, { accountId: ID_A, pin: true });
  assert.deepEqual([q.status, q.body], [202, { outcome: "queued" }]);
  assert.equal(sessionOf(busy)?.accountPinned, true);
  assert.equal(sessionOf(busy)?.pendingClaudeAccountId, ID_A);
});

void test("a move with no pin flag leaves the session unpinned, and a pin that is not a boolean is 400", async () => {
  const card = await liveCard("sa-no-pin");
  assert.equal((await post(card, { accountId: ID_A })).status, 200);
  assert.equal(sessionOf(card)?.accountPinned, undefined);
  assert.equal((await post(card, { accountId: ID_A, pin: "yes" })).status, 400);
});

void test("a pick of its own account on a stale stopped session is 200 recorded, clears the stale mark and pins it, with no moved event", async () => {
  const card = await liveCard("sa-stale");
  const session = sessionOf(card)!;
  await store.setSessionAccount(card, session.id, ID_A);
  await store.markAccountStale(card, session.id);
  fs.writeFileSync(path.join(fake.state, "dead.dsp-sa-stale"), "");
  const res = await post(card, { accountId: ID_A, pin: true });
  assert.deepEqual([res.status, res.body], [200, { outcome: "recorded" }]);
  assert.deepEqual(
    [
      sessionOf(card)?.claudeAccountId,
      sessionOf(card)?.claudeAccountStale,
      sessionOf(card)?.accountPinned,
    ],
    [ID_A, undefined, true],
  );
  const moved = store
    .listEvents(DEFAULT_BOARD_KEY, card, 50)
    .filter((e) => (e.type as string) === "account_moved");
  assert.deepEqual(moved, []);
});

void test("hostile body values are 400, 404 or 409, never 500, never echoed, and change nothing", async () => {
  const card = await liveCard("sa-hostile");
  const long = "x".repeat(10_000);
  const bodies: unknown[] = [
    ...["", "a", long, "../", "../../etc/passwd", "a\u0000b", {}, null, 0].map(
      (accountId) => ({ accountId }),
    ),
    ...["", "a", long, "../", "s\u0000id", {}, null].map((sessionId) => ({
      accountId: ID_A,
      sessionId,
    })),
    { accountId: ID_A, pin: "true" },
    { accountId: ID_A, pin: 1 },
    {},
    [],
  ];
  for (const body of bodies) {
    const res = await post(card, body);
    assert.ok([400, 404, 409].includes(res.status), JSON.stringify(body));
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes(long), "echoed the long value");
    assert.doesNotMatch(text, /\.\.\/|\\u0000|etc\/passwd/);
  }
  assert.deepEqual(
    [
      sessionOf(card)?.claudeAccountId,
      sessionOf(card)?.accountPinned,
      sessionOf(card)?.pendingClaudeAccountId,
    ],
    [undefined, undefined, undefined],
  );
});

void test("the answers of the move route carry no email and no token", async () => {
  const live = await liveCard("sa-redact");
  const lost = await liveCard("sa-redact-lost");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-sa-redact-lost"), "");
  const busy = await liveCard("sa-redact-busy", BUSY_PANE);
  const answers = [
    await post(live, { accountId: ID_A, pin: true }),
    await post(lost, { accountId: ID_A }),
    await post(busy, { accountId: ID_A }),
    await post(live, { accountId: ID_UNREGISTERED }),
    await post("no-such-card", { accountId: ID_A }),
  ];
  const text = JSON.stringify(answers);
  assert.doesNotMatch(text, /a@example\.com|@example\.com/);
  assert.doesNotMatch(text, /sk-ant/);
});

async function say(cardId: string, text: string) {
  const res = await fetch(
    `http://127.0.0.1:${port}/api/sessions/${cardId}/input`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    },
  );
  return { status: res.status, body: (await res.json()) as unknown };
}

const nextTick = () => new Promise((resolve) => setImmediate(resolve));

void test("a message sent while a terminal session moves is typed only after the move ended", async () => {
  const card = await liveCard("typed-after");
  const typed: unknown[] = [];
  const { send } = sessionTools;
  sessionTools.send = (_card, session) => {
    typed.push({ on: session.claudeAccountId, moving: cardLocked(card) });
    return Promise.resolve("confirmed");
  };
  try {
    const move = post(card, { accountId: ID_A });
    while (!cardLocked(card)) await nextTick();
    const reply = await say(card, "hello");
    assert.deepEqual(reply, { status: 200, body: { result: "confirmed" } });
    assert.deepEqual((await move).body, { outcome: "moved" });
  } finally {
    sessionTools.send = send;
  }
  assert.deepEqual(typed, [{ on: ID_A, moving: false }]);
});

void test("a message is refused, not typed, when the card stays locked for the whole wait", async () => {
  const card = await liveCard("still-locked");
  const { send } = sessionTools;
  const { waitMs } = cardLockTiming;
  let typed = false;
  sessionTools.send = () => {
    typed = true;
    return Promise.resolve("confirmed");
  };
  cardLockTiming.waitMs = 20;
  try {
    const reply = await withCardLock(card, () => say(card, "hello"));
    assert.deepEqual(reply, { status: 409, body: { error: "session-busy" } });
  } finally {
    sessionTools.send = send;
    cardLockTiming.waitMs = waitMs;
  }
  assert.equal(typed, false);
});

void test("a chat message sent the moment the turn ends runs on the account picked during the turn", async () => {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "end", "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    branch: "end",
  });
  const sessionId = sessionOf(created.id)!.id;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  const scenario = path.join(env.root, "turn-end.json");
  const log = path.join(env.root, "turn-end.jsonl");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ turns: [[{ type: "wait", ms: 300 }]] }),
  );
  process.env.FAKE_CLAUDE_STREAM_SCENARIO = scenario;
  process.env.FAKE_CLAUDE_STREAM_LOG = log;
  assert.equal((await say(created.id, "first")).status, 200);
  const picked = await post(created.id, { accountId: ID_A });
  assert.deepEqual(picked.body, { outcome: "queued" });
  while (stream.streamBusy(sessionId)) await nextTick();
  assert.deepEqual(await say(created.id, "second"), {
    status: 200,
    body: { result: "confirmed" },
  });
  while (stream.streamBusy(sessionId)) await nextTick();
  const entries = fs
    .readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const at = entries.findIndex(
    (e) => typeof e.stdin === "string" && e.stdin.includes("second"),
  );
  const child = entries
    .slice(0, at)
    .filter((e) => Array.isArray(e.argv))
    .at(-1);
  assert.equal(child?.configDir, accounts.accountDir(ID_A));
});
