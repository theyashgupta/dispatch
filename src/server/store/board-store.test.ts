import test from "node:test";
import assert from "node:assert/strict";
import type { EventEmitter } from "node:events";
import { isolateEnv } from "../test-support/fixtures.js";
import type { Card, PausedBy, SupervisorState } from "../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import { startedGroup } from "../test-support/group-fixtures.js";

isolateEnv();
const { redactCard } = await import("./board.store.js");

function card(sessions: Card["sessions"], activeSessionId?: string): Card {
  return {
    id: "c1",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "c1",
    identifier: "LOCAL-1",
    title: "t",
    description: null,
    priority: 0,
    column: "in_progress",
    updatedAt: "2026-09-02T00:00:00.000Z",
    hookToken: "secret-token",
    activeSessionId,
    sessions,
  };
}

async function seedPersistedCard(
  seeded: Card,
  schemaVersion: number,
): Promise<void> {
  const { openBoardDb } = await import("./board-db.js");
  const db = openBoardDb();
  const { cards: existing, meta } = db.readAll();
  db.persist(
    [...existing.filter((c) => c.id !== seeded.id), seeded],
    {
      syncedAt: meta.syncedAt ?? null,
      workspaceFolders: meta.workspaceFolders ?? [],
      lastUsed: meta.lastUsed ?? null,
      localTicketCounter: meta.localTicketCounter,
      groupTicketCounter: meta.groupTicketCounter,
      schemaVersion,
    },
    [],
  );
}

void test("redactCard surfaces the active session's account and strips secrets", () => {
  const wire = redactCard(
    card(
      [
        {
          id: "s1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-01T00:00:00.000Z",
          claudeAccountId: "default",
          tmuxSession: "dsp-LOCAL-1",
        },
        {
          id: "s2",
          createdAt: "2026-09-02T00:00:00.000Z",
          updatedAt: "2026-09-02T00:00:00.000Z",
          claudeAccountId: "11111111-1111-4111-8111-111111111111",
          tmuxSession: "dsp-LOCAL-1-2",
        },
      ],
      "s2",
    ),
  );
  assert.equal(wire.claudeAccountId, "11111111-1111-4111-8111-111111111111");
  assert.equal("hookToken" in wire, false);
  assert.equal("sessions" in wire, false);
  assert.deepEqual(
    wire.sessionSummaries?.map((s) => [s.id, s.claudeAccountId]),
    [
      ["s1", "default"],
      ["s2", "11111111-1111-4111-8111-111111111111"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(wire), /secret-token/);
});

void test("redactCard leaves the field absent when no session carries an account", () => {
  const wire = redactCard(
    card([{ id: "s1", createdAt: "x", updatedAt: "x" }], "s1"),
  );
  assert.equal("claudeAccountId" in wire, false);
  assert.equal("pendingClaudeAccountId" in wire, false);
  assert.equal("accountPinned" in wire, false);
});

void test("redactCard surfaces the queued account change and the pin of the active session only", () => {
  const wire = redactCard(
    card(
      [
        {
          id: "s1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-01T00:00:00.000Z",
          pendingClaudeAccountId: "other",
          accountPinned: false,
        },
        {
          id: "s2",
          createdAt: "2026-09-02T00:00:00.000Z",
          updatedAt: "2026-09-02T00:00:00.000Z",
          claudeAccountId: "default",
          pendingClaudeAccountId: "acct-b",
          accountPinned: true,
        },
      ],
      "s2",
    ),
  );
  assert.equal(wire.pendingClaudeAccountId, "acct-b");
  assert.equal(wire.accountPinned, true);
  const unpinned = redactCard(
    card(
      [
        {
          id: "s1",
          createdAt: "x",
          updatedAt: "x",
          accountPinned: false,
        },
      ],
      "s1",
    ),
  );
  assert.equal("accountPinned" in unpinned, false);
});

void test("recordResumeFailure carries an account reason into resumeError, else the fixed copy", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "resume reason",
    "",
  );
  await store.recordResumeFailure(
    created.id,
    undefined,
    "Claude account a***@example.com has no config directory; re-login from Settings, Accounts",
  );
  assert.equal(
    store.getCard(created.id)?.resumeError,
    "Resume failed: Claude account a***@example.com has no config directory; re-login from Settings, Accounts",
  );
  await store.recordResumeFailure(created.id);
  assert.match(
    store.getCard(created.id)?.resumeError ?? "",
    /^Resume failed\. The worktree may be gone/,
  );
});

void test("setClaudeSessionId appends a node per new conversation id and mirrors the latest one", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "node history",
    "",
  );
  await store.completeStart(created.id, undefined, {
    workspacePath: "/tmp/ws-nodes",
    tmuxSession: "dsp-nodes",
    branch: "nodes",
  });
  const session = () => store.getCard(created.id)!.sessions![0];

  await store.setClaudeSessionId(created.id, undefined, "conv-a");
  assert.equal(session().claudeSessions?.length, 1);
  assert.equal(session().claudeSessions?.[0]?.id, "conv-a");
  assert.equal(
    session().claudeSessions?.[0]?.createdAt,
    session().claudeSessions?.[0]?.lastActiveAt,
  );
  assert.equal(session().claudeSessionId, "conv-a");
  assert.equal(store.getCard(created.id)?.claudeSessionId, "conv-a");

  await new Promise((r) => setTimeout(r, 2));
  await store.setClaudeSessionId(created.id, undefined, "conv-b");
  assert.deepEqual(
    session().claudeSessions?.map((n) => n.id),
    ["conv-a", "conv-b"],
  );
  assert.equal(store.getCard(created.id)?.claudeSessionId, "conv-b");

  await new Promise((r) => setTimeout(r, 2));
  await store.setClaudeSessionId(created.id, undefined, "conv-a");
  assert.equal(session().claudeSessions?.length, 2, "no duplicate node");
  assert.equal(
    store.getCard(created.id)?.claudeSessionId,
    "conv-b",
    "a late event of an older conversation never changes the latest",
  );

  await new Promise((r) => setTimeout(r, 2));
  await store.startClaudeSession(
    created.id,
    undefined,
    "conv-a",
    new Date().toISOString(),
  );
  assert.equal(
    store.getCard(created.id)?.claudeSessionId,
    "conv-a",
    "a SessionStart of an older conversation makes it latest again",
  );
});

void test("setClaudeSessionId drops a throttled bump on the latest node without persisting or broadcasting", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "throttle",
    "",
  );
  await store.completeStart(created.id, undefined, {
    workspacePath: "/tmp/ws-throttle",
    tmuxSession: "dsp-throttle",
    branch: "throttle",
  });
  await store.setClaudeSessionId(created.id, undefined, "conv-t");
  const before = store.getCard(created.id)!.sessions![0].claudeSessions![0];
  let changes = 0;
  const onChange = () => {
    changes += 1;
  };
  store.on("change", onChange);
  try {
    await store.setClaudeSessionId(created.id, undefined, "conv-t");
  } finally {
    store.off("change", onChange);
  }
  assert.equal(changes, 0, "no broadcast inside the throttle window");
  assert.deepEqual(
    store.getCard(created.id)!.sessions![0].claudeSessions![0],
    before,
  );
});

void test("setClaudeSessionId is a no-op for an unknown card or an unresolvable session", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "no session yet",
    "",
  );
  await store.setClaudeSessionId("nope", undefined, "conv-x");
  await store.setClaudeSessionId(created.id, "ghost", "conv-x");
  await store.setClaudeSessionId(created.id, undefined, "conv-x");
  assert.equal(store.getCard(created.id)?.sessions, undefined);
  assert.equal(store.getCard(created.id)?.claudeSessionId, undefined);
});

void test("markClaudeSessionMissing keeps the node, moves the mirror to the previous node, then to absent", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "missing", "");
  await store.completeStart(created.id, undefined, {
    workspacePath: "/tmp/ws-missing",
    tmuxSession: "dsp-missing",
    branch: "missing",
  });
  await store.setClaudeSessionId(created.id, undefined, "conv-1");
  await new Promise((r) => setTimeout(r, 2));
  await store.setClaudeSessionId(created.id, undefined, "conv-2");
  const session = () => store.getCard(created.id)!.sessions![0];

  await store.markClaudeSessionMissing(created.id, undefined, "conv-2");
  assert.equal(session().claudeSessions?.length, 2, "node kept");
  assert.equal(typeof session().claudeSessions?.[1]?.missingAt, "string");
  assert.equal(store.getCard(created.id)?.claudeSessionId, "conv-1");

  const firstStamp = session().claudeSessions?.[1]?.missingAt;
  await store.markClaudeSessionMissing(created.id, undefined, "conv-2");
  assert.equal(session().claudeSessions?.[1]?.missingAt, firstStamp);

  await store.markClaudeSessionMissing(created.id, undefined, "conv-1");
  assert.equal(store.getCard(created.id)?.claudeSessionId, undefined);
  assert.equal(session().claudeSessions?.length, 2);

  const stampsBefore = session().claudeSessions?.map((n) => n.missingAt);
  await store.markClaudeSessionMissing(created.id, undefined, "never-seen");
  await store.markClaudeSessionMissing("nope", undefined, "conv-1");
  await store.markClaudeSessionMissing(created.id, "ghost", "conv-1");
  assert.equal(session().claudeSessions?.length, 2);
  assert.deepEqual(
    session().claudeSessions?.map((n) => n.missingAt),
    stampsBefore,
    "an unknown node, card, or session changes nothing",
  );
});

void test("redactCard never exposes claudeSessions on the wire", () => {
  const wire = redactCard(
    card(
      [
        {
          id: "s1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-01T00:00:00.000Z",
          claudeSessionId: "conv-a",
          claudeSessions: [
            {
              id: "conv-a",
              createdAt: "2026-09-01T00:00:00.000Z",
              lastActiveAt: "2026-09-01T00:00:00.000Z",
            },
          ],
        },
        { id: "s2", createdAt: "x", updatedAt: "x" },
      ],
      "s1",
    ),
  );
  assert.doesNotMatch(JSON.stringify(wire), /claudeSessions/);
});

void test("boot migration to schema version 2 gives each recorded conversation id one node and keeps the mirror", async () => {
  const { store } = await import("./board.store.js");
  const legacy: Card = {
    ...card(
      [
        {
          id: "s-legacy",
          createdAt: "2026-08-01T00:00:00.000Z",
          updatedAt: "2026-08-02T00:00:00.000Z",
          claudeSessionId: "conv-legacy",
          workspacePath: "/tmp/ws-legacy",
        },
        {
          id: "s-bare",
          createdAt: "2026-08-03T00:00:00.000Z",
          updatedAt: "2026-08-03T00:00:00.000Z",
        },
      ],
      "s-legacy",
    ),
    id: "legacy-1",
    issueId: "legacy-1",
    identifier: "LOCAL-77",
    claudeSessionId: "conv-legacy",
    workspacePath: "/tmp/ws-legacy",
  };
  delete (legacy as Partial<Card>).hookToken;
  await seedPersistedCard(legacy, 1);

  await store.load();
  const migrated = store.getCard("legacy-1")!;
  assert.deepEqual(migrated.sessions![0].claudeSessions, [
    {
      id: "conv-legacy",
      createdAt: "2026-08-01T00:00:00.000Z",
      lastActiveAt: "2026-08-02T00:00:00.000Z",
    },
  ]);
  assert.equal(migrated.sessions![1].claudeSessions, undefined);
  assert.equal(migrated.claudeSessionId, "conv-legacy");
  const { openBoardDb } = await import("./board-db.js");
  const afterFirst = openBoardDb().readAll();
  assert.equal(afterFirst.meta.schemaVersion, 3);
  const firstJson = JSON.stringify(
    afterFirst.cards.find((c) => c.id === "legacy-1"),
  );

  await store.load();
  const afterSecond = openBoardDb().readAll();
  assert.equal(
    JSON.stringify(afterSecond.cards.find((c) => c.id === "legacy-1")),
    firstJson,
    "second boot changes nothing",
  );
});

void test("a persisted board with retired preview fields loads and drops them", async () => {
  const { store } = await import("./board.store.js");
  const retired = {
    previews: [{ port: 5173, url: "http://localhost:5173" }],
    previewsUnknown: { category: "detection unavailable" },
  };
  const old: Card = {
    ...card([
      {
        id: "s-old",
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-02T00:00:00.000Z",
        ...retired,
      },
    ]),
    id: "retired-1",
    issueId: "retired-1",
    identifier: "LOCAL-79",
    ...retired,
  };
  await seedPersistedCard(old, 1);

  await store.load();
  const loaded = store.getCard("retired-1");
  assert.ok(loaded);
  for (const obj of [loaded, loaded.sessions![0]]) {
    assert.equal(Object.hasOwn(obj, "previews"), false);
    assert.equal(Object.hasOwn(obj, "previewsUnknown"), false);
  }
});

void test("a boot that converts a pre-session card saves the converted card", async () => {
  const { store } = await import("./board.store.js");
  const flat: Card = {
    ...card(undefined),
    id: "flat-1",
    issueId: "flat-1",
    identifier: "LOCAL-78",
    tmuxSession: "dsp-flat-1",
    workspacePath: "/tmp/ws-flat",
  };
  delete (flat as Partial<Card>).sessions;
  await seedPersistedCard(flat, 1);

  await store.load();
  const { openBoardDb } = await import("./board-db.js");
  const persisted = openBoardDb()
    .readAll()
    .cards.find((c) => c.id === "flat-1");
  assert.equal(persisted?.sessions?.length, 1);
  assert.equal(persisted?.sessions?.[0].provider, "claude");
  assert.equal(persisted?.sessions?.[0].tmuxSession, "dsp-flat-1");
});

void test("downgrade repair copies an older build's flat conversation id into the record and gives it a node", async () => {
  const { store } = await import("./board.store.js");
  const drifted: Card = {
    ...card(
      [
        {
          id: "s-drift",
          createdAt: "2026-08-05T00:00:00.000Z",
          updatedAt: "2026-08-05T00:00:00.000Z",
          workspacePath: "/tmp/ws-drift",
        },
      ],
      "s-drift",
    ),
    id: "drift-1",
    issueId: "drift-1",
    identifier: "LOCAL-78",
    claudeSessionId: "conv-old-build",
    workspacePath: "/tmp/ws-drift",
  };
  delete (drifted as Partial<Card>).hookToken;
  await seedPersistedCard(drifted, 2);
  await store.load();
  const repaired = store.getCard("drift-1")!;
  assert.equal(repaired.sessions![0].claudeSessionId, "conv-old-build");
  assert.equal(
    repaired.sessions![0].claudeSessions?.map((n) => n.id).join(),
    "conv-old-build",
  );
  assert.equal(repaired.claudeSessionId, "conv-old-build");
});

async function parkedCardWithSession(title: string) {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  await store.moveCardManual(created.id, "parked");
  const card = store.getCard(created.id)!;
  assert.equal(card.column, "parked");
  return { store, cardId: card.id, sessionId: card.activeSessionId! };
}

void test("applyMarker while parked records the key, keeps the column and emits no event", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("parked-consume");
  const before = store.listEvents(DEFAULT_BOARD_KEY, cardId, 50).length;
  await store.applyMarker(
    cardId,
    sessionId,
    "agent_done",
    "shipped",
    "DONE|shipped",
    "status_agent_done",
  );
  const card = store.getCard(cardId)!;
  assert.equal(card.column, "parked");
  assert.equal(card.statusReason, undefined);
  assert.equal(card.lastMarker, "DONE|shipped");
  assert.equal(
    card.sessions?.find((s) => s.id === sessionId)?.lastMarker,
    "DONE|shipped",
  );
  assert.equal(
    store.listEvents(DEFAULT_BOARD_KEY, cardId, 50).length,
    before,
    "no event",
  );

  await store.applyMarker(
    cardId,
    sessionId,
    "agent_done",
    "shipped",
    "DONE|shipped",
    "status_agent_done",
  );
  assert.equal(store.getCard(cardId)?.column, "parked", "identical key no-op");
});

void test("flipBack from parked lands in in_progress and keeps the consumed marker deduped", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("parked-flip");
  await store.applyMarker(
    cardId,
    sessionId,
    "agent_done",
    undefined,
    "DONE|",
    "status_agent_done",
  );
  assert.equal(await store.flipBack(cardId, sessionId), true);
  const card = store.getCard(cardId)!;
  assert.equal(card.column, "in_progress");
  assert.equal(card.lastMarker, "DONE|", "flip from parked keeps lastMarker");

  await store.applyMarker(
    cardId,
    sessionId,
    "agent_done",
    undefined,
    "DONE|",
    "status_agent_done",
  );
  assert.equal(
    store.getCard(cardId)?.column,
    "in_progress",
    "stale pane marker stays deduped after the flip",
  );

  await store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    "which?",
    "NEEDS_INPUT|which?",
    "status_needs_input",
  );
  assert.equal(
    store.getCard(cardId)?.column,
    "needs_input",
    "new marker applies",
  );
});

void test("applyMarker stamps columnSince on a column change and leaves it on a consumed or deduped marker", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("since-marker");
  const parkedSince = store.getCard(cardId)?.columnSince;
  await store.applyMarker(
    cardId,
    sessionId,
    "agent_done",
    undefined,
    "DONE|since",
    "status_agent_done",
  );
  assert.equal(store.getCard(cardId)?.columnSince, parkedSince, "consumed");
  assert.equal(await store.flipBack(cardId, sessionId), true);
  const started = Date.now();
  await store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    "which?",
    "NEEDS_INPUT|since",
    "status_needs_input",
  );
  const stamped = store.getCard(cardId)?.columnSince;
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.ok(Date.parse(stamped!) >= started);
  await store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    "which?",
    "NEEDS_INPUT|since",
    "status_needs_input",
  );
  assert.equal(store.getCard(cardId)?.columnSince, stamped, "deduped");
});

void test("flipBack stamps columnSince", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("since-flip");
  const started = Date.now();
  assert.equal(await store.flipBack(cardId, sessionId), true);
  const stamped = store.getCard(cardId)?.columnSince;
  assert.ok(Date.parse(stamped!) >= started);
});

void test("flipBack writes the event reason it is given, and agent responded by default", async () => {
  const reasons = async (name: string, eventReason?: string) => {
    const { store, cardId, sessionId } = await parkedCardWithSession(name);
    await store.flipBack(cardId, sessionId, undefined, eventReason);
    return store
      .listEvents(DEFAULT_BOARD_KEY, cardId, 50)
      .filter((e) => e.type === "move_auto")
      .map((e) => e.reason);
  };
  assert.ok(
    (await reasons("flip-reason", "invented reason")).includes(
      "invented reason",
    ),
  );
  assert.ok((await reasons("flip-default")).includes("agent responded"));
});

void test("setPendingWork stores the work on the session record and clears it with undefined", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("pending-work");
  const work = {
    description: "run the suite",
    since: "2026-01-01T00:00:00.000Z",
    wakes: 1,
    agents: 0,
  };
  const stored = () =>
    store.getCard(cardId)?.sessions?.find((x) => x.id === sessionId)
      ?.pendingWork;
  await store.setPendingWork(cardId, sessionId, work);
  assert.deepEqual(stored(), work);
  await store.setPendingWork("no-such-card", sessionId, work);
  await store.setPendingWork(cardId, sessionId, undefined);
  assert.equal(stored(), undefined);
});

void test("moveCardManual stamps columnSince only when the column changes", async () => {
  const { store, cardId } = await parkedCardWithSession("since-manual");
  const parkedSince = store.getCard(cardId)?.columnSince;
  const started = Date.now();
  await store.moveCardManual(cardId, "done");
  const stamped = store.getCard(cardId)?.columnSince;
  assert.ok(Date.parse(stamped!) >= started);
  await store.moveCardManual(cardId, "done");
  assert.equal(store.getCard(cardId)?.columnSince, stamped, "no-op move");
  assert.ok(parkedSince !== undefined);
});

void test("parked to done stamps every session's cleanup schedule and done to parked clears it", async () => {
  const { store, cardId } = await parkedCardWithSession("parked-cleanup");
  await store.moveCardManual(cardId, "done");
  let card = store.getCard(cardId)!;
  assert.equal(card.column, "done");
  assert.equal(typeof card.cleanupDueAt, "number");
  assert.ok(card.sessions?.every((s) => typeof s.cleanupDueAt === "number"));

  await store.moveCardManual(cardId, "parked");
  card = store.getCard(cardId)!;
  assert.equal(card.column, "parked");
  assert.equal(card.cleanupDueAt, undefined);
  assert.ok(card.sessions?.every((s) => s.cleanupDueAt === undefined));
});

void test("parked is never a source for a manual move into agent_done", async () => {
  const { store, cardId } = await parkedCardWithSession("parked-no-agent-done");
  await store.moveCardManual(cardId, "agent_done");
  assert.equal(store.getCard(cardId)?.column, "parked");
});

void test("redactCard emits one widened summary for a single-session card, active and without secrets", () => {
  const wire = redactCard(
    card(
      [
        {
          id: "s1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-03T00:00:00.000Z",
          tmuxSession: "dsp-LOCAL-1",
          branch: "dispatch/LOCAL-1",
          workspace: { folder: "/Users/me/code/acme-app", repos: [] },
          lastMarker: "NEEDS_INPUT",
          hookToken: "hook-secret",
          workspacePath: "/Users/me/code/acme-app/.dispatch/LOCAL-1",
          claudeSessions: [
            {
              id: "conv-a",
              createdAt: "2026-09-01T00:00:00.000Z",
              lastActiveAt: "2026-09-01T00:00:00.000Z",
            },
          ],
        },
      ],
      "s1",
    ),
  );
  assert.equal(wire.sessionCount, undefined);
  assert.deepEqual(wire.sessionSummaries, [
    {
      id: "s1",
      ordinal: 1,
      lost: false,
      active: true,
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-03T00:00:00.000Z",
      branch: "dispatch/LOCAL-1",
      workspaceFolder: "acme-app",
      lastMarker: "NEEDS_INPUT",
      claudeAccountId: undefined,
      claudeAccountStale: undefined,
      cleanupBlocked: undefined,
      prs: undefined,
      prsUnknown: undefined,
      contextPercent: undefined,
      model: undefined,
      cost: undefined,
      usage: undefined,
      state: undefined,
      stateReason: undefined,
      stateSince: undefined,
      transcriptPath: undefined,
    },
  ]);
  const json = JSON.stringify(wire);
  for (const secret of [
    "hook-secret",
    "workspacePath",
    "claudeSessions",
    "/Users/me/code",
  ]) {
    assert.equal(json.includes(secret), false, secret);
  }
});

void test("redactCard marks exactly one summary active for a two-session card and keeps ordinals and sessionCount", () => {
  const wire = redactCard(
    card(
      [
        {
          id: "s2",
          createdAt: "2026-09-02T00:00:00.000Z",
          updatedAt: "2026-09-02T00:00:00.000Z",
          tmuxSession: "dsp-LOCAL-1-2",
        },
        {
          id: "s1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-01T00:00:00.000Z",
        },
      ],
      "s2",
    ),
  );
  assert.equal(wire.sessionCount, 2);
  assert.deepEqual(
    wire.sessionSummaries?.map((s) => [s.id, s.ordinal, s.active, s.lost]),
    [
      ["s1", 1, false, true],
      ["s2", 2, true, false],
    ],
  );
  assert.equal(wire.sessionSummaries?.filter((s) => s.active).length, 1);
});

void test("redactCard emits no summaries for a card without sessions", () => {
  assert.equal(redactCard(card(undefined)).sessionSummaries, undefined);
  assert.equal(redactCard(card([])).sessionSummaries, undefined);
});

void test("redactCard keeps every secret off a multi-session summary", () => {
  const secretSession = (id: string, createdAt: string) => ({
    id,
    createdAt,
    updatedAt: createdAt,
    tmuxSession: `dsp-${id}`,
    ttydPort: 7681,
    hookToken: `hook-${id}`,
    claudeSessionId: `conv-${id}`,
    claudeSessions: [{ id: `conv-${id}`, createdAt, lastActiveAt: createdAt }],
    workspacePath: `/Users/me/code/app/.dispatch/${id}`,
    workspace: { folder: "/Users/me/code/app", repos: [] },
  });
  const wire = redactCard(
    card(
      [
        secretSession("s1", "2026-09-01T00:00:00.000Z"),
        secretSession("s2", "2026-09-02T00:00:00.000Z"),
        secretSession("s3", "2026-09-03T00:00:00.000Z"),
      ],
      "s2",
    ),
  );
  const summaries = JSON.stringify(wire.sessionSummaries);
  for (const secret of [
    "hook-",
    "conv-",
    "ttydPort",
    "/Users/me",
    "workspacePath",
    "claudeSessions",
  ]) {
    assert.equal(summaries.includes(secret), false, secret);
  }
  assert.deepEqual(
    wire.sessionSummaries?.map((s) => s.workspaceFolder),
    ["app", "app", "app"],
  );
});

void test("a stale mark shows on the wire summary and setSessionAccount clears it", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("stale-wire");
  const staleOf = () =>
    redactCard(store.getCard(cardId)!).sessionSummaries?.find(
      (s) => s.id === sessionId,
    )?.claudeAccountStale;
  assert.equal(staleOf(), undefined);
  await store.markAccountStale(cardId, sessionId);
  assert.equal(staleOf(), true);
  await store.setSessionAccount(cardId, sessionId, "default");
  assert.equal(staleOf(), undefined);
  assert.equal(
    store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)
      ?.claudeAccountId,
    "default",
  );
});

const markOf = (sessionId: string, pids = [101]) => ({
  at: "2026-10-13T00:00:00.000Z",
  by: "user" as const,
  sessionId,
  pids,
});

type Released = { type: string; pausedPids?: number[]; pausedAt?: string };

function collect(
  store: EventEmitter,
  type: string,
): { events: Released[]; stop: () => void } {
  const events: Released[] = [];
  const onActivity = (e: Released) => {
    if (e.type === type) events.push(e);
  };
  store.on("activity", onActivity);
  return { events, stop: () => store.off("activity", onActivity) };
}

void test("markCardPaused writes the mark for the active live session and answers true", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession("mark-ok");
  assert.equal(
    await store.markCardPaused(cardId, sessionId, markOf(sessionId, [])),
    true,
  );
  assert.deepEqual(store.getCard(cardId)!.paused, markOf(sessionId, []));
  await store.setPausedPids(cardId, [101, 102]);
  assert.deepEqual(store.getCard(cardId)!.paused?.pids, [101, 102]);
  await store.clearCardPaused(cardId);
  assert.equal(store.getCard(cardId)!.paused, null);
});

void test("markCardPaused refuses a lost card, a changed session and an unknown card", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession("mark-no");
  assert.equal(
    await store.markCardPaused(
      cardId,
      "other-session",
      markOf("other-session"),
    ),
    false,
  );
  assert.equal(
    await store.markCardPaused("missing", sessionId, markOf(sessionId)),
    false,
  );
  await store.markSessionLost(cardId, sessionId);
  assert.equal(
    await store.markCardPaused(cardId, sessionId, markOf(sessionId)),
    false,
  );
  assert.equal(store.getCard(cardId)!.paused ?? null, null);
});

void test("losing the only session clears the paused mark", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("lost-paused");
  await store.markCardPaused(cardId, sessionId, markOf(sessionId, [101, 102]));
  const lost = collect(store, "session_lost");
  await store.markSessionLost(cardId, sessionId);
  lost.stop();
  const card = store.getCard(cardId)!;
  assert.equal(card.sessionLost, true);
  assert.equal(card.paused, null);
  assert.equal(lost.events.length, 1);
  assert.deepEqual(lost.events[0].pausedPids, [101, 102]);
  assert.equal(lost.events[0].pausedAt, "2026-10-13T00:00:00.000Z");
});

void test("losing the only session of an unpaused card emits session_lost without pausedPids", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("lost-unpaused");
  const lost = collect(store, "session_lost");
  await store.markSessionLost(cardId, sessionId);
  lost.stop();
  assert.equal(lost.events.length, 1);
  assert.equal(lost.events[0].pausedPids, undefined);
});

void test("losing one session keeps the paused mark while a sibling is live", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("sibling-paused");
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  assert.equal(
    store.getCard(cardId)?.sessions?.find((s) => s.id === reserved!.sessionId)
      ?.provider,
    "claude",
  );
  await store.completeStart(cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-sibling-paused-2",
    tmuxSession: "dsp-sibling-paused-2",
    branch: "sibling-paused-2",
  });
  const active = store.getCard(cardId)!.activeSessionId!;
  await store.markCardPaused(cardId, active, markOf(active));
  await store.markSessionLost(cardId, sessionId);
  const card = store.getCard(cardId)!;
  assert.equal(card.sessionLost, false);
  assert.deepEqual(card.paused, markOf(active));
});

void test("losing the paused session while a sibling is live clears the mark and emits its pids", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession(
    "sibling-lost-paused",
  );
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  await store.completeStart(cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-sibling-lost-paused-2",
    tmuxSession: "dsp-sibling-lost-paused-2",
    branch: "sibling-lost-paused-2",
  });
  const active = store.getCard(cardId)!.activeSessionId!;
  assert.notEqual(active, sessionId);
  await store.markCardPaused(cardId, active, markOf(active, [101, 102]));
  const lost = collect(store, "session_lost");
  await store.markSessionLost(cardId, active);
  lost.stop();
  const card = store.getCard(cardId)!;
  assert.equal(card.sessionLost, false);
  assert.equal(card.activeSessionId, sessionId);
  assert.equal(card.paused, null);
  assert.equal(lost.events.length, 1);
  assert.deepEqual(lost.events[0].pausedPids, [101, 102]);
  assert.equal(lost.events[0].pausedAt, "2026-10-13T00:00:00.000Z");
});

void test("unwinding a paused group clears the mark and emits its pids on group_unwound", async () => {
  const { store } = await import("./board.store.js");
  const { g } = await startedGroup(store);
  await store.markCardPaused(
    g.id,
    g.activeSessionId!,
    markOf(g.activeSessionId!, [201, 202]),
  );
  const unwound = collect(store, "group_unwound");
  const res = await store.unwindGroup(g.id, "todo");
  unwound.stop();
  assert.equal(res.ok, true);
  assert.equal(store.getCard(g.id), undefined);
  assert.equal(unwound.events.length, 1);
  assert.deepEqual(unwound.events[0].pausedPids, [201, 202]);
  assert.equal(unwound.events[0].pausedAt, "2026-10-13T00:00:00.000Z");
  assert.equal(res.ok && res.row.card.paused, null);
});

void test("resetCard clears the paused mark and emits its pids", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("reset-paused");
  await store.markCardPaused(cardId, sessionId, markOf(sessionId, [101, 102]));
  const reset = collect(store, "session_reset");
  await store.resetCard(cardId);
  reset.stop();
  assert.equal(store.getCard(cardId)!.paused, null);
  assert.deepEqual(reset.events[0].pausedPids, [101, 102]);
  assert.equal(reset.events[0].pausedAt, "2026-10-13T00:00:00.000Z");
});

void test("finishCleanup clears the paused mark and emits its pids", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("cleanup-paused");
  await store.markCardPaused(cardId, sessionId, markOf(sessionId, [101, 102]));
  const cleanup = collect(store, "cleanup");
  await store.finishCleanup(cardId, sessionId);
  cleanup.stop();
  assert.equal(store.getCard(cardId)!.paused, null);
  assert.deepEqual(cleanup.events[0].pausedPids, [101, 102]);
  assert.equal(cleanup.events[0].pausedAt, "2026-10-13T00:00:00.000Z");
});

void test("completeStart keeps the paused mark", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("start-paused");
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  await store.markCardPaused(cardId, sessionId, markOf(sessionId));
  await store.completeStart(cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-start-paused-2",
    tmuxSession: "dsp-start-paused-2",
    branch: "start-paused-2",
  });
  assert.deepEqual(store.getCard(cardId)!.paused, markOf(sessionId));
});

void test("putChat writes the row in queue order with no board change broadcast", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  let changes = 0;
  const onChange = () => changes++;
  store.on("change", onChange);
  const row = {
    id: "chat-store-1",
    title: "Chat",
    folder: "/tmp/chat-store-1",
    scratch: true,
    permissionMode: "ask" as const,
    state: "idle" as const,
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    lastMessageAt: "2026-12-12T00:00:00.000Z",
  };
  try {
    await store.putChat(row);
    await store.putChat({ ...row, title: "Renamed" });
  } finally {
    store.off("change", onChange);
  }
  assert.equal(store.getChat(row.id)?.title, "Renamed");
  assert.equal(changes, 0);
});

void test("a failed deleteChat rejects for the caller, and the next chat write still runs", async (t) => {
  const { store } = await import("./board.store.js");
  await store.load();
  const row = {
    id: "chat-store-2",
    title: "Chat",
    folder: "/tmp/chat-store-2",
    scratch: true,
    permissionMode: "ask" as const,
    state: "idle" as const,
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    lastMessageAt: "2026-12-12T00:00:00.000Z",
  };
  await store.putChat(row);
  const db = (store as unknown as { db: { deleteChat: (id: string) => void } })
    .db;
  const failing = t.mock.method(db, "deleteChat", () => {
    throw new Error("disk full");
  });
  await assert.rejects(store.deleteChat(row.id), /disk full/);
  failing.mock.restore();
  assert.equal(store.getChat(row.id)?.title, "Chat");
  await store.putChat({ ...row, title: "After" });
  assert.equal(store.getChat(row.id)?.title, "After");
  await store.deleteChat(row.id);
  assert.equal(store.getChat(row.id), undefined);
});

const { store: ruleStore } = await import("./board.store.js");
const { assertRule, columnOf } =
  await import("../test-support/in-progress-rule.js");

async function ruleCardStarted(title: string) {
  await ruleStore.load();
  const created = await ruleStore.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  const fields = {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  };
  await ruleStore.completeStart(created.id, undefined, fields);
  const sessionId = ruleStore.getCard(created.id)!.activeSessionId!;
  assert.equal(columnOf(created.id), "in_progress", "setup: start column");
  return { cardId: created.id, sessionId, fields };
}

async function ruleCardFinished(title: string, state: SupervisorState) {
  const card = await ruleCardStarted(title);
  await ruleStore.applyMarker(
    card.cardId,
    card.sessionId,
    "agent_done",
    undefined,
    "DONE built",
    "status_agent_done",
  );
  await ruleStore.setSessionStateIfSession(card.cardId, card.sessionId, state);
  assert.equal(columnOf(card.cardId), "agent_done", "setup: finished column");
  return card;
}

for (const row of [
  { state: "idle", works: false },
  { state: "working", works: true },
] as const) {
  void test(
    `a reattach to a live session that is ${row.state} ${row.works ? "puts" : "does not put"} the card in In progress`,
    { todo: row.works ? undefined : "a reattach does not check the agent" },
    async () => {
      const card = await ruleCardFinished(`reattach-${row.state}`, row.state);
      await ruleStore.attachExistingSession(
        card.cardId,
        card.sessionId,
        card.fields,
      );
      assert.equal(
        ruleStore.getCard(card.cardId)?.statusReason,
        "Already running, reattached",
        "setup: reattached",
      );
      assertRule(card.cardId, row.works);
    },
  );

  void test(
    `a drag of a card whose session is ${row.state} ${row.works ? "puts" : "does not put"} it in In progress`,
    { todo: row.works ? undefined : "a drag does not check the agent" },
    async () => {
      const card = await ruleCardFinished(`drag-${row.state}`, row.state);
      await ruleStore.moveCardManual(card.cardId, "in_progress");
      assertRule(card.cardId, row.works);
    },
  );
}

void test("a drag of an inbox card with no session does not put it in In progress", async () => {
  const card = await ruleStore.createLocalCard(
    DEFAULT_BOARD_KEY,
    "no agent",
    "",
  );
  await ruleStore.moveCardManual(card.id, "inbox");
  assert.equal(columnOf(card.id), "inbox", "setup: start column");
  assert.equal(ruleStore.getCard(card.id)?.sessions?.length ?? 0, 0, "setup");
  await ruleStore.moveCardManual(card.id, "in_progress");
  assertRule(card.id, false);
});

for (const row of [
  { by: "user", works: false },
  { by: "memory", works: true },
] satisfies { by: PausedBy; works: boolean }[]) {
  void test(`a pause by ${row.by} ${row.works ? "keeps the card in" : "takes the card out of"} In progress`, async () => {
    const card = await ruleCardStarted(`pause-${row.by}`);
    const wrote = await ruleStore.markCardPaused(card.cardId, card.sessionId, {
      at: "2026-12-01T00:00:00.000Z",
      by: row.by,
      sessionId: card.sessionId,
      pids: [101],
    });
    assert.equal(wrote, true, "setup: paused");
    assertRule(card.cardId, row.works);
  });
}

void test("a restored group with only lost sessions is not in In progress, and its members are not", async () => {
  const { g, a, b } = await startedGroup(ruleStore);
  assert.equal((await ruleStore.unwindGroup(g.id, "todo")).ok, true, "setup");
  assert.equal((await ruleStore.restoreGroup(g.id)).ok, true, "setup");
  const live = ruleStore
    .getCard(g.id)
    ?.sessions?.some((s) => s.tmuxSession != null);
  assert.equal(live, false, "setup: no live session");
  for (const id of [g.id, a.id, b.id]) assertRule(id, false);
});

void test("applyMarker writes the notice with the move, applies an equal key again on request, and clearNotice removes it", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "notice", "");
  await store.completeStart(created.id, undefined, {
    workspacePath: "/tmp/ws-notice",
    tmuxSession: "dsp-notice",
    branch: "notice",
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  const ask = (opts?: Parameters<typeof store.applyMarker>[6]) =>
    store.applyMarker(
      created.id,
      sessionId,
      "needs_input",
      "pick a name",
      "NEEDS_INPUT pick a name",
      "status_needs_input",
      opts,
    );
  const sent = () =>
    store.snapshot(DEFAULT_BOARD_KEY).cards.find((c) => c.id === created.id)
      ?.notice;
  const rows = () =>
    store
      .listEvents(DEFAULT_BOARD_KEY, created.id, 50)
      .filter((e) => e.type === "status_needs_input").length;

  await ask({ notice: { key: "k" } });
  assert.deepEqual(sent(), { key: "k" });
  await ask({ notice: { key: "k", repeat: true } });
  assert.deepEqual(sent(), { key: "k" }, "an equal key is dropped");
  assert.equal(rows(), 1);
  await ask({ again: true, notice: { key: "k", repeat: true } });
  assert.deepEqual(sent(), { key: "k", repeat: true });
  assert.equal(rows(), 2);

  await store.load();
  assert.deepEqual(sent(), { key: "k", repeat: true }, "kept over a reload");
  await store.clearNotice(created.id);
  assert.equal(sent(), undefined);
  await store.clearNotice("no-such-card");
});

void test("a delayed reattach clear cannot erase a later status reason", async () => {
  const { cardId } = await ruleCardStarted("late-clear");
  await ruleStore.setStatusReason(cardId, "Attached, no turn runs");
  await ruleStore.setStatusReason(cardId, null, "Already running, reattached");
  assert.equal(
    ruleStore.getCard(cardId)?.statusReason,
    "Attached, no turn runs",
  );
});

void test("a user pause silences its notice and rollback restores the previous notice", async () => {
  const { cardId, sessionId } = await ruleCardStarted("silent-pause");
  const before = ruleStore.getCard(cardId)?.notice;
  const mark = markOf(sessionId);
  await ruleStore.markCardPaused(cardId, sessionId, mark);
  assert.equal(ruleStore.getCard(cardId)?.notice?.repeat, true);
  await ruleStore.clearCardPaused(cardId, mark);
  assert.deepEqual(ruleStore.getCard(cardId)?.notice, before);
});

void test("a parked missing conversation leaves no fallback across reload", async () => {
  const { store } = await import("./board.store.js");
  await store.load();
  const { id } = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "missing parked",
    "",
  );
  await store.completeStart(id, undefined, {
    workspacePath: "/tmp/park",
    tmuxSession: "dsp-park",
    branch: "park",
  });
  const sid = store.getCard(id)!.activeSessionId!;
  await store.setClaudeSessionId(id, sid, "older");
  await store.setClaudeSessionId(id, sid, "saved");
  await store.setSessionStateIfSession(id, sid, "released");
  await store.markClaudeSessionMissing(id, sid, "saved", "parked");
  await store.load();
  const saved = store.getCard(id)!;
  assert.equal(saved.claudeSessionId, undefined);
  assert.equal(saved.sessions![0].claudeSessionId, undefined);
  assert.ok(
    saved.sessions![0].claudeSessions?.find((n) => n.id === "saved")?.missingAt,
  );
  assert.equal(
    saved.sessions![0].claudeSessions?.find((n) => n.id === "older")?.missingAt,
    undefined,
  );
  await store.setStatusReason(id, "Newer");
  await store.setStatusReason(id, "Resuming the session", null);
  assert.equal(store.getCard(id)?.statusReason, "Newer");
});

void test("The session summary carries the agent label", () => {
  const wire = redactCard(
    card(
      [{ id: "s", createdAt: "", updatedAt: "", agentLabel: "Helper" }],
      "s",
    ),
  );
  assert.equal(wire.sessionSummaries?.[0]?.agentLabel, "Helper");
});

void test("the active session summary carries the turn end until the next turn", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession("turn-end");
  const end = "2026-01-01T00:00:00.000Z";
  const read = () =>
    redactCard(store.getCard(cardId)!).sessionSummaries?.find(
      (s) => s.id === sessionId,
    )?.turnEndedAt;
  await store.setTurnEnded(cardId, sessionId, end);
  assert.equal(read(), end);
  await store.setTurnEnded(cardId, sessionId, undefined);
  assert.equal(read(), undefined);
});

void test("50 tool events in one turn make no write and no change notice after the first clear, and a Stop makes one", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession("turn-50");
  const db = (
    store as unknown as { db: { persist: (...args: unknown[]) => unknown } }
  ).db;
  const persist = db.persist.bind(db);
  let writes = 0;
  let changes = 0;
  db.persist = (...args) => {
    writes += 1;
    return persist(...args);
  };
  const onChange = () => changes++;
  store.on("change", onChange);
  try {
    await store.setTurnEnded(cardId, sessionId, new Date().toISOString());
    await store.setTurnEnded(cardId, sessionId, undefined);
    assert.deepEqual([writes, changes], [2, 2]);
    await Promise.all(
      Array.from({ length: 50 }, () =>
        store.setTurnEnded(cardId, sessionId, undefined),
      ),
    );
    assert.deepEqual([writes, changes], [2, 2]);
    await store.setTurnEnded(cardId, sessionId, new Date().toISOString());
    assert.deepEqual([writes, changes], [3, 3]);
  } finally {
    store.off("change", onChange);
    db.persist = persist;
  }
});

void test("an empty turn end clear does not broadcast a board change", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("turn-empty");
  let changes = 0;
  const onChange = () => changes++;
  store.on("change", onChange);
  try {
    await store.setTurnEnded(cardId, sessionId, undefined);
    assert.equal(changes, 0);
    const stop = store.setTurnEnded(
      cardId,
      sessionId,
      new Date().toISOString(),
    );
    const clear = store.setTurnEnded(cardId, sessionId, undefined);
    await Promise.all([stop, clear]);
    assert.equal(changes, 2);
  } finally {
    store.off("change", onChange);
  }
});

void test("a card session keeps unknown fields after a model change", async () => {
  const now = new Date().toISOString();
  const row = { id: "old", createdAt: now, updatedAt: now, extra: "keep" };
  await seedPersistedCard(card([row], row.id), 3);
  const { store } = await import("./board.store.js");
  await store.load();
  const old = store.getCard("c1")!.sessions![0];
  const { sessionProvider } = await import("../../shared/active-session.js");

  assert.equal(sessionProvider(old), "claude");

  await store.setSessionModelChoice("c1", old.id, { effort: "high" });
  await store.load();
  const saved = store.getCard("c1")!.sessions![0];
  assert.equal(saved.modelChoice?.effort, "high");
  assert.equal(Reflect.get(saved, "extra"), "keep");
});

void test("a pane state write keeps a turn only during work or a permission prompt", async () => {
  const { store, cardId, sessionId } = await parkedCardWithSession("pane-stop");
  const start = "2026-01-01T00:00:00.000Z";
  const read = () =>
    redactCard(store.getCard(cardId)!).sessionSummaries?.find(
      (s) => s.id === sessionId,
    )?.turnStartedAt;
  const keepsStart: Record<SupervisorState, boolean> = {
    working: true,
    permission_prompt: true,
    idle: false,
    needs_input: false,
    handoff_ready: false,
    roadmap_complete: false,
    usage_limit_dialog: false,
    usage_limit_wait: false,
    api_error: false,
    stale: false,
    frozen: false,
    lost: false,
    shell_prompt: false,
    paused: false,
    released: false,
    stopped: false,
  };
  for (const state of Object.keys(keepsStart) as SupervisorState[]) {
    await store.setSessionStateIfSession(cardId, sessionId, "idle");
    await store.setTurnStarted(cardId, sessionId, start);
    assert.equal(read(), start);
    await store.setSessionStateIfSession(cardId, sessionId, state);
    assert.equal(read(), keepsStart[state] ? start : undefined, state);
  }
});

void test("board reload drops a live start and keeps a recorded end", async () => {
  const { store, cardId, sessionId } =
    await parkedCardWithSession("reload-turn");
  const ended = await parkedCardWithSession("reload-ended");
  const at = "2026-01-01T00:00:00.000Z";
  await store.setTurnStarted(cardId, sessionId, at);
  await store.setTurnEnded(ended.cardId, ended.sessionId, at);
  await store.load();
  const session = store
    .getCard(cardId)
    ?.sessions?.find((s) => s.id === sessionId);
  assert.ok(session);
  assert.equal(session.turnStartedAt, undefined);
  assert.equal(
    store.getCard(ended.cardId)?.sessions?.find((s) => s.id === ended.sessionId)
      ?.turnEndedAt,
    at,
  );
});
