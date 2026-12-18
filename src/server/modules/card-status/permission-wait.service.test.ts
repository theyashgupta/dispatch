import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const {
  closePermissionWait,
  endQuestion,
  forgetPermissionWait,
  openPermissionWait,
  permissionWaitOf,
  showRefusal,
} = await import("./permission-wait.service.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
after(() => env.cleanup());

async function startedCard(title: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = () => store.getCard(created.id)!;
  const sessionId = card().activeSessionId!;
  const marker = () =>
    card().sessions!.find((s) => s.id === sessionId)!.lastMarker;
  return { cardId: created.id, sessionId, card, marker };
}

void test("a permission dialog moves the card to Needs input and names the tool", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-open");
  await openPermissionWait(cardId, sessionId, "Bash");
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "waiting on permission for Bash");
  assert.ok(permissionWaitOf(cardId, sessionId));
});

void test("a tool name that is not a plain name reads as a tool", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-bad-tool");
  await openPermissionWait(cardId, sessionId, "rm -rf /; echo");
  assert.equal(card().statusReason, "waiting on permission for a tool");
  const second = await startedCard("pw-no-tool");
  await openPermissionWait(second.cardId, second.sessionId, 42);
  assert.equal(second.card().statusReason, "waiting on permission for a tool");
});

void test("the end of the wait moves the card back and restores the marker that the dialog replaced", async () => {
  const { cardId, sessionId, card, marker } = await startedCard("pw-close");
  await store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    "pick a name",
    "NEEDS_INPUT pick a name",
    "status_needs_input",
  );
  await store.flipBack(cardId, sessionId);
  assert.equal(marker(), "NEEDS_INPUT pick a name");
  await openPermissionWait(cardId, sessionId, "Bash");
  assert.notEqual(marker(), "NEEDS_INPUT pick a name");
  await closePermissionWait(cardId, sessionId);
  assert.equal(card().column, "in_progress");
  assert.equal(marker(), "NEEDS_INPUT pick a name");
  assert.equal(permissionWaitOf(cardId, sessionId), undefined);
});

void test("after a restart the stored marker brings the wait back", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-restart");
  await openPermissionWait(cardId, sessionId, "Edit");
  forgetPermissionWait(cardId, sessionId);
  const wait = permissionWaitOf(cardId, sessionId);
  assert.ok(wait);
  assert.equal(wait.reason, "waiting on permission for Edit");
  assert.equal(wait.call, null);
  await closePermissionWait(cardId, sessionId);
  assert.equal(card().column, "in_progress");
});

const rowsOf = (cardId: string) =>
  store
    .listEvents(DEFAULT_BOARD_KEY, cardId, 50)
    .map(({ type, fromCol, toCol, reason, source }) => ({
      type,
      fromCol,
      toCol,
      reason,
      source,
    }))
    .reverse()
    .slice(2);

const OPENED = (tool: string) => ({
  type: "status_needs_input",
  fromCol: "in_progress",
  toCol: "needs_input",
  reason: `waiting on permission for ${tool}`,
  source: null,
});
const CLOSED = {
  type: "move_auto",
  fromCol: "needs_input",
  toCol: "in_progress",
  reason: "agent responded",
  source: null,
};
const ASKED = "NEEDS_INPUT pick a name";

async function parkedQuestion(
  cardId: string,
  sessionId: string,
  key = ASKED,
  reason = "pick a name",
) {
  await store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    reason,
    key,
    "status_needs_input",
  );
}

void test("E1 opening a wait writes one status_needs_input row, and applyMarker gets no opts", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-e1");
  const spy = mock.method(store, "applyMarker");
  try {
    await openPermissionWait(cardId, sessionId, "Bash");
    assert.equal(spy.mock.callCount(), 1);
    const args = spy.mock.calls[0]?.arguments ?? [];
    assert.equal(args.length, 6);
    assert.deepEqual(args.slice(0, 3), [cardId, sessionId, "needs_input"]);
    assert.equal(args[3], "waiting on permission for Bash");
    assert.equal(args[5], "status_needs_input");
  } finally {
    spy.mock.restore();
  }
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "waiting on permission for Bash");
  assert.deepEqual(rowsOf(cardId), [OPENED("Bash")]);
});

void test("E2 closing a wait moves the card back with the reason in third position, and the marker is cleared", async () => {
  const { cardId, sessionId, card, marker } = await startedCard("pw-e2");
  await openPermissionWait(cardId, sessionId, "Bash");
  const spy = mock.method(store, "flipBack");
  try {
    await closePermissionWait(cardId, sessionId);
    assert.equal(spy.mock.callCount(), 1);
    assert.deepEqual(spy.mock.calls[0]?.arguments, [
      cardId,
      sessionId,
      undefined,
    ]);
  } finally {
    spy.mock.restore();
  }
  assert.equal(card().column, "in_progress");
  assert.equal(marker(), undefined);
  assert.deepEqual(rowsOf(cardId), [OPENED("Bash"), CLOSED]);
});

void test("E3 a refusal shown while the wait is open stays on the card after the close, prefix stripped", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-e3");
  await openPermissionWait(cardId, sessionId, "Bash");
  await showRefusal(cardId, sessionId, "pane: \u2502 rm -rf x");
  assert.equal(card().statusReason, "waiting on permission for Bash");
  await closePermissionWait(cardId, sessionId);
  assert.equal(card().column, "in_progress");
  assert.equal(card().statusReason, "Supervisor answered No: rm -rf x");
  assert.deepEqual(rowsOf(cardId), [
    OPENED("Bash"),
    { ...CLOSED, reason: "agent responded" },
  ]);
});

void test("E4 a rebuilt wait has no call and no held card, and a second dialog keeps the first marker", async () => {
  const one = await startedCard("pw-e4a");
  await openPermissionWait(one.cardId, one.sessionId, "Edit", "call-1");
  forgetPermissionWait(one.cardId, one.sessionId);
  const wait = permissionWaitOf(one.cardId, one.sessionId);
  assert.equal(wait?.call, null);
  assert.equal(wait?.reason, "waiting on permission for Edit");
  assert.equal(wait?.before.held, false);
  await closePermissionWait(one.cardId, one.sessionId);
  assert.equal(one.card().column, "in_progress");

  const two = await startedCard("pw-e4b");
  await parkedQuestion(two.cardId, two.sessionId);
  await store.flipBack(two.cardId, two.sessionId);
  assert.equal(two.marker(), ASKED);
  await openPermissionWait(two.cardId, two.sessionId, "Bash");
  await openPermissionWait(two.cardId, two.sessionId, "Write");
  assert.equal(
    permissionWaitOf(two.cardId, two.sessionId)?.before.marker,
    ASKED,
  );
  await closePermissionWait(two.cardId, two.sessionId);
  assert.equal(two.marker(), ASKED);
  assert.equal(two.card().column, "in_progress");
  assert.equal(permissionWaitOf(two.cardId, two.sessionId), undefined);
});

void test("E5 a question marker that the dialog replaced: the end of the question keeps the wait, the close frees the card", async () => {
  const { cardId, sessionId, card, marker } = await startedCard("pw-e5");
  const pause = "NEEDS_INPUT waiting on AskUserQuestion (x)";
  await parkedQuestion(
    cardId,
    sessionId,
    pause,
    "waiting on AskUserQuestion (x)",
  );
  await openPermissionWait(cardId, sessionId, "Bash");
  assert.equal(permissionWaitOf(cardId, sessionId)?.before.held, true);
  await endQuestion(cardId, sessionId);
  assert.equal(card().column, "needs_input");
  assert.equal(permissionWaitOf(cardId, sessionId)?.before.held, false);
  await closePermissionWait(cardId, sessionId);
  assert.equal(card().column, "in_progress");
  assert.equal(marker(), undefined);
  assert.deepEqual(rowsOf(cardId), [
    {
      ...OPENED("x"),
      reason: "waiting on AskUserQuestion (x)",
    },
    { ...OPENED("Bash"), fromCol: "needs_input" },
    CLOSED,
  ]);
});

void test("E6 a prompt closes a wait on the hook path, and a refusal text waits for the close", async () => {
  const { cardId, sessionId, card } = await startedCard("pw-e6");
  await openPermissionWait(cardId, sessionId, "Bash");
  await showRefusal(cardId, sessionId, "pane: rm -rf y");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
    prompt: "go on",
  });
  assert.equal(card().column, "in_progress");
  assert.equal(permissionWaitOf(cardId, sessionId), undefined);
  assert.equal(card().statusReason, "Supervisor answered No: rm -rf y");
});

void test("E7 a close that races the open and a double close leave no stale wait", async () => {
  const { cardId, sessionId, card, marker } = await startedCard("pw-e7");
  const opened = openPermissionWait(cardId, sessionId, "Bash");
  const closes = Promise.all([
    closePermissionWait(cardId, sessionId),
    closePermissionWait(cardId, sessionId),
  ]);
  await Promise.race([
    Promise.all([opened, closes]),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("deadlock")), 2_000).unref(),
    ),
  ]);
  assert.equal(card().column, "in_progress");
  assert.equal(marker(), undefined);
  assert.equal(permissionWaitOf(cardId, sessionId), undefined);
  assert.deepEqual(rowsOf(cardId), [OPENED("Bash"), CLOSED]);
});

void test("a wait close signals its session and call once", async () => {
  const { onPermissionWaitClosed } =
    await import("./permission-wait.service.js");
  const { cardId, sessionId } = await startedCard("close-signal");
  const seen: [string, string | null][] = [];
  onPermissionWaitClosed((id, call) => seen.push([id, call]));
  await openPermissionWait(cardId, sessionId, "Bash", "first");
  await closePermissionWait(cardId, sessionId);
  await openPermissionWait(cardId, sessionId, "Bash");
  await closePermissionWait(cardId, sessionId);
  await closePermissionWait(cardId, sessionId);
  assert.deepEqual(seen, [
    [sessionId, "first"],
    [sessionId, null],
  ]);
});
