import test, { after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import fs from "node:fs";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { ConflictError } from "../../shared/errors/index.js";

const env = isolateEnv();
const { DISPATCH_DATA_DIR } = await import("../../store/data-dir.js");
assert.notEqual(
  path.resolve(DISPATCH_DATA_DIR),
  path.join(os.userInfo().homedir, ".dispatch"),
  "test bound to the live board.db",
);
const { store } = await import("../../store/board.store.js");
const { tempRepoWithWorkspace } =
  await import("../../test-support/git-fixtures.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const { sessionStarter } = await import("./start-session.js");
const { moveCard } = await import("./card-move.js");
const { doneStopTools } = await import("./done-stop.js");

const fixture = await tempRepoWithWorkspace();
const starts: string[] = [];
sessionStarter.start = (id) => {
  starts.push(id);
  return Promise.resolve();
};
setOrchestrationConfig({ linearApiKey: "" });
await store.load();
after(() => {
  fs.rmSync(fixture.root, { recursive: true, force: true });
  env.cleanup();
});

const ticket = (title: string) =>
  store.createLocalCard(DEFAULT_BOARD_KEY, title, "");

void test("moveCard moves a To Do card to Parked and back", async () => {
  const card = await ticket("movable");
  await moveCard(card.id, "parked");
  assert.equal(store.getCard(card.id)?.column, "parked");
  await moveCard(card.id, "todo");
  assert.equal(store.getCard(card.id)?.column, "todo");
});

void test("moveCard refuses Agent Done and a bare start with 409 and leaves the column", async () => {
  const card = await ticket("blocked");
  for (const column of ["agent_done", "in_progress"] as const) {
    await assert.rejects(moveCard(card.id, column), ConflictError, column);
    assert.equal(store.getCard(card.id)?.column, "todo", column);
  }
});

void test("moveCard promotes an Inbox card only to To Do", async () => {
  const card = await ticket("inbox card");
  await moveCard(card.id, "inbox");
  assert.equal(store.getCard(card.id)?.column, "inbox");
  await assert.rejects(
    moveCard(card.id, "parked"),
    (err) =>
      err instanceof ConflictError &&
      err.code === "inbox cards can only be promoted to To Do",
  );
  await moveCard(card.id, "todo");
  assert.equal(store.getCard(card.id)?.column, "todo");
});

async function blockedTicket(...blockers: string[]) {
  const card = await ticket("blocked");
  await store.setCardWorkspace(card.id, {
    folder: fixture.root,
    repos: [{ path: fixture.repo, base: "main" }],
  });
  await store.setBlockedBy(card.id, blockers);
  return card;
}

void test("a move to Done starts the blocked To Do card that it unblocks", async () => {
  const blocker = await ticket("blocker");
  const card = await blockedTicket(blocker.id);
  await moveCard(blocker.id, "done");
  await waitFor(
    () => Promise.resolve(starts.includes(card.id)),
    2000,
    "blocked card start",
  );
  assert.equal(store.getCard(card.id)?.column, "todo");
});

void test("a move to another column starts nothing", async () => {
  const blocker = await ticket("blocker");
  const other = await ticket("other");
  const card = await blockedTicket(blocker.id);
  await store.moveCardManual(blocker.id, "done");
  await moveCard(other.id, "parked");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(starts.includes(card.id), false);
  await moveCard(other.id, "todo");
  await moveCard(other.id, "done");
  await waitFor(
    () => Promise.resolve(starts.includes(card.id)),
    2000,
    "blocked card start",
  );
});

const killed: string[] = [];
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: (tmuxSession: string | undefined) => {
    killed.push(tmuxSession ?? "");
    return Promise.resolve();
  },
  terminate: () => Promise.resolve(),
});

async function liveTicket(title: string) {
  const card = await ticket(title);
  await store.completeStart(card.id, undefined, {
    workspacePath: path.join(fixture.root, title),
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  return card;
}

void test("a move to Done stops the sessions of the card", async () => {
  const card = await liveTicket("arrives");
  await moveCard(card.id, "done");
  await waitFor(
    () => Promise.resolve(killed.length > 0),
    2000,
    "killed session",
  );
  assert.deepEqual(killed, ["dsp-arrives"]);
  assert.equal(store.getCard(card.id)?.sessions?.[0].state, "stopped");
  assert.equal(store.getCard(card.id)?.column, "done");
});

void test("a Done to Done move leaves a live session alone", async () => {
  killed.length = 0;
  const card = await liveTicket("already-done");
  await store.moveCardManual(card.id, "done");
  await moveCard(card.id, "done");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(killed, []);
  assert.equal(store.getCard(card.id)?.tmuxSession, "dsp-already-done");
});

void test("a move to a column other than Done stops nothing", async () => {
  killed.length = 0;
  const card = await liveTicket("stays-live");
  await moveCard(card.id, "parked");
  await moveCard(card.id, "in_review");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(killed, []);
  assert.equal(store.getCard(card.id)?.tmuxSession, "dsp-stays-live");
});

void test("a drag to In Progress with no agent at work is refused with a message that says why", async () => {
  const card = await ticket("idle drag");
  await store.completeStart(card.id, undefined, {
    workspacePath: "/tmp/idle",
    branch: "idle",
    tmuxSession: "dsp-idle",
  });
  await moveCard(card.id, "parked");
  const history = () => store.listEvents(DEFAULT_BOARD_KEY, card.id, 50);
  const before = history();
  await assert.rejects(
    moveCard(card.id, "in_progress"),
    (e) =>
      e instanceof ConflictError &&
      e.code ===
        "No agent is working on this card. Send a prompt, and the card moves to In Progress by itself.",
  );
  assert.equal(store.getCard(card.id)?.column, "parked");
  assert.deepEqual(history(), before);
});

void test("a drag to In Progress is allowed while an agent works", async () => {
  const { turnStarted } = await import("../../modules/card-status/index.js");
  const card = await ticket("busy drag");
  await store.completeStart(card.id, undefined, {
    workspacePath: "/tmp/busy",
    branch: "busy",
    tmuxSession: "dsp-busy",
  });
  await turnStarted(
    { cardId: card.id, sessionId: store.getCard(card.id)!.activeSessionId! },
    "go",
  );
  await moveCard(card.id, "in_review");
  await moveCard(card.id, "in_progress");
  assert.equal(store.getCard(card.id)?.column, "in_progress");
});

void test("a paused turn cannot be dragged back to In Progress", async () => {
  const { turnStarted } = await import("../../modules/card-status/index.js");
  const { id } = await liveTicket("paused");
  const sessionId = store.getCard(id)!.activeSessionId!;
  await turnStarted({ cardId: id, sessionId }, "go");
  await store.markCardPaused(id, sessionId, {
    at: new Date().toISOString(),
    by: "user",
    sessionId,
    pids: [101],
  });
  await assert.rejects(
    moveCard(id, "in_progress"),
    (error) =>
      error instanceof ConflictError &&
      error.code === "This card is paused. Unpause it first.",
  );
  assert.equal(store.getCard(id)?.column, "needs_input");
});
