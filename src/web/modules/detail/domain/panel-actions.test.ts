import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import {
  moreMenuItems,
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
  const done = card({ column: "done", workspacePath: "/w" });
  assert.deepEqual(
    moreMenuItems({ ...done, source: "local", groupId: "g" }, both),
    ["sync", "unwind", "cleanup"],
  );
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

test("Start shows for a To Do card with a handler only", () => {
  assert.equal(showStartButton({ column: "todo" }, true), true);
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
  assert.equal(
    showStartRetry({ startError, provisioningStep: "worktree" }),
    false,
  );
  assert.equal(showStartRetry({}), false);
});
