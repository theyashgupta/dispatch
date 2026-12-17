import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const {
  closePermissionWait,
  forgetPermissionWait,
  openPermissionWait,
  permissionWaitOf,
} = await import("./permission-wait.service.js");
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
