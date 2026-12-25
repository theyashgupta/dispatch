import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import {
  moreMenuItems,
  moveBoardBlock,
  moveBoardTargets,
  movedFromText,
  showStartAnother,
  showStartButton,
  showStartRetry,
} from "./panel-actions.js";

function card(extra: Partial<Card>): Card {
  return {
    id: "c1",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "c1",
    identifier: "LOCAL-1",
    title: "A card",
    description: null,
    priority: 0,
    column: "in_progress",
    updatedAt: "2026-10-14T00:00:00.000Z",
    ...extra,
  };
}

const both = { unwind: true, reset: true, cleanup: true };

test("a started card with only Reset has one menu item", () => {
  assert.deepEqual(moreMenuItems(card({ tmuxSession: "t" }), both), ["reset"]);
});

test("a fresh To Do card has only Move to Inbox", () => {
  assert.deepEqual(moreMenuItems(card({ column: "todo" }), both), ["inbox"]);
});

test("a local card lists Sync and Reset in menu order", () => {
  assert.deepEqual(
    moreMenuItems(card({ source: "local", workspacePath: "/w" }), both),
    ["sync", "reset"],
  );
});

test("a missing handler drops Reset and Unwind", () => {
  const started = card({ tmuxSession: "t", groupId: "g" });
  assert.deepEqual(
    moreMenuItems(started, { unwind: false, reset: false, cleanup: false }),
    [],
  );
  assert.deepEqual(moreMenuItems(card({ groupId: "g" }), both), ["unwind"]);
});

test("a Done card that still holds a workspace lists Clean up now after the other items", () => {
  const done = card({ column: "done", source: "local", workspacePath: "/w" });
  assert.deepEqual(moreMenuItems(done, both), ["sync", "cleanup", "reset"]);
  assert.deepEqual(moreMenuItems({ ...done, groupId: "g" }, both), ["unwind"]);
  assert.equal(
    moreMenuItems(done, { ...both, cleanup: false }).includes("cleanup"),
    false,
  );
  assert.equal(
    moreMenuItems(card({ column: "done" }), both).includes("cleanup"),
    false,
  );
  assert.equal(
    moreMenuItems(card({ workspacePath: "/w" }), both).includes("cleanup"),
    false,
  );
});

test("Open a chat leads the menu for a card with no live session and a handler", () => {
  const withChat = { ...both, openChat: true };
  assert.deepEqual(moreMenuItems(card({ column: "todo" }), withChat), [
    "chat",
    "inbox",
  ]);
  assert.deepEqual(moreMenuItems(card({ column: "todo" }), both), ["inbox"]);
  assert.equal(
    moreMenuItems(card({ tmuxSession: "t" }), withChat).includes("chat"),
    false,
  );
});

test("Start shows for a To Do card with a handler only", () => {
  assert.equal(showStartButton({ column: "todo" }, true), true);
  assert.equal(showStartButton({ column: "todo", groupId: "g" }, true), false);
  assert.equal(
    showStartButton(
      { column: "todo", startError: { step: "worktree", stderr: "" } },
      true,
    ),
    false,
  );
  assert.equal(showStartButton({ column: "todo" }, false), false);
  assert.equal(showStartButton({ column: "inbox" }, true), false);
  assert.equal(showStartButton({ column: "in_progress" }, true), false);
});

test("Retry shows for a start error until provisioning begins", () => {
  const startError = { step: "creating worktrees", stderr: "boom" };
  assert.equal(showStartRetry({ startError }), true);
  assert.equal(showStartRetry({ startError, groupId: "g" }), false);
  assert.equal(
    showStartRetry({ startError, provisioningStep: "worktree" }),
    false,
  );
  assert.equal(showStartRetry({}), false);
});

test("Move to board follows Unwind for a local card when another board is open", () => {
  assert.deepEqual(
    moreMenuItems(card({ source: "local", groupId: "g" }), {
      ...both,
      moveBoard: true,
    }),
    ["unwind", "board"],
  );
});

test("Move to board is hidden for a Linear ticket and when no board is open", () => {
  assert.deepEqual(moreMenuItems(card({}), { ...both, moveBoard: true }), []);
  assert.deepEqual(
    moreMenuItems(card({ source: "linear" }), { ...both, moveBoard: true }),
    [],
  );
  assert.deepEqual(
    moreMenuItems(card({ source: "local" }), { ...both, moveBoard: false }),
    ["sync"],
  );
});

test("moveBoardBlock names the reason a card cannot move", () => {
  assert.equal(
    moveBoardBlock({}),
    "A Linear ticket stays on the board of its team.",
  );
  assert.equal(moveBoardBlock({ source: "group" }), "Unwind the group first.");
  assert.equal(
    moveBoardBlock({ source: "local", groupId: "g" }),
    "Unwind the group first.",
  );
  assert.equal(
    moveBoardBlock({ source: "local", provisioningStep: "worktree" }),
    "Wait until the session has started.",
  );
  assert.equal(
    moveBoardBlock({ source: "local", blockedBy: ["c2"] }),
    "Remove the blocked-by links first.",
  );
  assert.equal(moveBoardBlock({ source: "local", blockedBy: [] }), null);
});

test("moveBoardTargets keeps the open boards other than the current one", () => {
  const boards = [
    { key: "LOCAL", archived: false },
    { key: "ACME", archived: false },
    { key: "OLD", archived: true },
  ];
  assert.deepEqual(
    moveBoardTargets(boards, "LOCAL").map((b) => b.key),
    ["ACME"],
  );
  assert.deepEqual(moveBoardTargets([boards[0]], "LOCAL"), []);
});

test("movedFromText lists every former id, oldest first", () => {
  assert.equal(movedFromText({ identifier: "QA-1" }), null);
  assert.equal(
    movedFromText({ identifier: "QA-1", formerIdentifiers: [] }),
    null,
  );
  assert.equal(
    movedFromText({
      identifier: "QA-1",
      formerIdentifiers: ["LOCAL-3", "ACME-1"],
    }),
    "Moved from LOCAL-3, ACME-1.",
  );
});

test("movedFromText names the kept session folder only when it has an old name", () => {
  const moved = { identifier: "QA-1", formerIdentifiers: ["LOCAL-3"] };
  assert.equal(
    movedFromText({ ...moved, workspacePath: "/ws/local/LOCAL-3-2/" }),
    "Moved from LOCAL-3. The session, folder and branch keep the name LOCAL-3-2.",
  );
  assert.equal(
    movedFromText({ ...moved, workspacePath: "/ws/qa/QA-1-2" }),
    "Moved from LOCAL-3.",
  );
  assert.equal(
    movedFromText({ ...moved, workspacePath: "/ws/qa/QA-1" }),
    "Moved from LOCAL-3.",
  );
});

test("only an idle live terminal with a handler offers Park session", () => {
  const idle = card({
    column: "needs_input",
    state: "idle",
    tmuxSession: "t",
    activeSessionId: "s",
  });
  const handlers = { ...both, park: true };
  assert.deepEqual(moreMenuItems(idle, handlers), ["park", "reset"]);
  assert.deepEqual(moreMenuItems(idle, both), ["reset"]);
  for (const change of [
    { column: "in_progress" },
    { state: "released" },
    { state: "working" },
    { state: "permission_prompt" },
    { sessionLost: true },
    { tmuxSession: undefined },
    { sessionRuntime: "stream" },
    { paused: { by: "user", at: "", sessionId: "s", pids: [] } },
    { provisioningStep: "worktree" },
    { groupId: "other" },
  ] satisfies Partial<Card>[]) {
    assert.ok(
      !moreMenuItems({ ...idle, ...change }, handlers).includes("park"),
    );
  }
});

test("a parked card without a saved conversation id hides Resume session", () => {
  const parked = card({
    state: "released",
    activeSessionId: "s",
    tmuxSession: "t",
    claudeSessionId: undefined,
  });
  assert.equal(
    moreMenuItems(parked, { ...both, resume: true }).includes("resume"),
    false,
  );
});

test("a parked terminal offers Resume session even when lost", () => {
  const parked = card({
    state: "released",
    tmuxSession: "t",
    claudeSessionId: "saved",
    activeSessionId: "s",
  });
  const handlers = { ...both, park: true, resume: true };
  assert.deepEqual(moreMenuItems(parked, handlers), ["resume", "reset"]);
  assert.ok(!moreMenuItems(parked, both).includes("resume"));
  assert.ok(
    moreMenuItems(
      { ...parked, sessionLost: true, tmuxSession: undefined },
      handlers,
    ).includes("resume"),
  );
  for (const change of [
    { state: "idle" },
    { activeSessionId: undefined },
    { sessionRuntime: "stream" },
    { groupId: "other" },
    { cleaningUp: true },
  ] satisfies Partial<Card>[]) {
    assert.ok(
      !moreMenuItems({ ...parked, ...change }, handlers).includes("resume"),
    );
  }
});

test("a parked To Do card shows Start only for a lost terminal with a saved conversation", () => {
  const parked = card({
    column: "todo",
    state: "released",
    activeSessionId: "s",
  });
  assert.equal(showStartButton(parked, true), false);
  const saved = { ...parked, claudeSessionId: "saved" };
  assert.equal(showStartButton(saved, true), false);
  assert.equal(showStartButton({ ...saved, sessionLost: true }, true), true);
});

test("a local To Do member offers Unwind and hides Inbox and Sync", () => {
  const todo = card({ source: "local", column: "todo" });
  assert.deepEqual(moreMenuItems(todo, both), ["inbox", "sync"]);
  assert.deepEqual(moreMenuItems({ ...todo, groupId: "g" }, both), ["unwind"]);
});

test("Start is hidden for a running chat on To Do", () => {
  const chat = card({ column: "todo", sessionRuntime: "stream" });
  assert.equal(showStartButton(chat, true), false);
  assert.equal(showStartButton({ ...chat, sessionLost: true }, true), true);
});

test("Inbox hides Start another session even with a workspace", () => {
  const ready = card({ workspacePath: "/work" });
  assert.equal(showStartAnother(ready), true);
  assert.equal(showStartAnother({ ...ready, column: "inbox" }), false);
});
