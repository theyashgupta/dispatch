import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card, SessionSummary } from "../../../../shared/types.js";
import {
  dragSelectionIds,
  isForceDimmed,
  isMultiSelectable,
  pruneSelection,
  startGroupBlockedTitle,
} from "./drag-selection.js";

test("a grabbed card inside a selection of two or more drags the whole selection", () => {
  assert.deepEqual(dragSelectionIds("a", new Set(["a", "b", "c"])), [
    "a",
    "b",
    "c",
  ]);
});

test("a grabbed card outside the selection drags alone", () => {
  assert.equal(dragSelectionIds("z", new Set(["a", "b"])), null);
});

test("a selection of one drags alone", () => {
  assert.equal(dragSelectionIds("a", new Set(["a"])), null);
});

test("a selected resting card dims while another selected card is dragged", () => {
  const selected = new Set(["a", "b"]);
  assert.equal(isForceDimmed("b", "a", selected), true);
});

test("the dragged card itself, an unselected card and an idle board do not force dim", () => {
  const selected = new Set(["a", "b"]);
  assert.equal(isForceDimmed("a", "a", selected), false);
  assert.equal(isForceDimmed("c", "a", selected), false);
  assert.equal(isForceDimmed("b", null, selected), false);
  assert.equal(isForceDimmed("b", "z", selected), false);
});

function card(over: Partial<Card> & { id: string }): Card {
  return { column: "todo", source: "linear", ...over } as Card;
}

test("only an ungrouped non-group To Do card is multi-selectable", () => {
  assert.equal(isMultiSelectable(card({ id: "a" })), true);
  assert.equal(isMultiSelectable(card({ id: "a", groupId: "g" })), false);
  assert.equal(isMultiSelectable(card({ id: "a", source: "group" })), false);
  assert.equal(
    isMultiSelectable(card({ id: "a", column: "in_progress" })),
    false,
  );
});

test("pruneSelection keeps To Do ids and drops grouped, group, moved and missing cards", () => {
  const cards = [
    card({ id: "todo" }),
    card({ id: "grouped", groupId: "g" }),
    card({ id: "group", source: "group" }),
    card({ id: "moved", column: "done" }),
  ];
  const pruned = pruneSelection(
    new Set(["todo", "grouped", "group", "moved", "gone"]),
    cards,
  );
  assert.deepEqual([...pruned], ["todo"]);
});

test("pruneSelection keeps a selected card whose move is still in flight", () => {
  const cards = [card({ id: "a", column: "needs_input" }), card({ id: "b" })];
  const selected = new Set(["a", "b"]);
  assert.equal(pruneSelection(selected, cards, new Set(["a"])), selected);
  assert.deepEqual([...pruneSelection(selected, cards)], ["b"]);
});

test("pruneSelection returns the same set when nothing was removed", () => {
  const selected = new Set(["a", "b"]);
  assert.equal(
    pruneSelection(selected, [card({ id: "a" }), card({ id: "b" })]),
    selected,
  );
});

test("a card with session history stays multi-selectable and is not pruned", () => {
  const used = card({
    id: "a",
    sessionSummaries: [
      {
        id: "s",
        ordinal: 1,
        active: false,
        lost: true,
        branch: "work",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
      },
    ],
  });
  const fresh = card({ id: "b" });
  const selected = new Set(["a", "b"]);
  assert.equal(isMultiSelectable(used), true);
  assert.equal(pruneSelection(selected, [used, fresh]), selected);
});

test("group start is available when no selected card has session history", () => {
  const fresh = [card({ id: "a" }), card({ id: "b" })];
  assert.equal(startGroupBlockedTitle(fresh), null);
});

test("group start names only the card with session history", () => {
  const used = card({ id: "a", identifier: "A-1", branch: "work" });
  assert.equal(
    startGroupBlockedTitle([used, card({ id: "b" })]),
    "A-1 has session history and cannot join a group",
  );
});

test("group start names both cards with session history in order", () => {
  const first = card({ id: "a", identifier: "A-1", branch: "work" });
  const second = card({ id: "b", identifier: "A-2", workspacePath: "/work" });
  assert.equal(
    startGroupBlockedTitle([first, second]),
    "A-1 has session history and cannot join a group. A-2 has session history and cannot join a group",
  );
});

test("group start allows a failed first start and checks sibling summaries", () => {
  const active = {
    id: "s",
    ordinal: 1,
    active: true,
    lost: true,
    workspaceFolder: "repo",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  };
  const failed = card({
    id: "a",
    identifier: "A-1",
    workspace: { folder: "/repo", repos: [] },
    startError: { step: "setup", stderr: "failed" },
    activeSessionId: active.id,
    sessionSummaries: [active],
  });
  const fresh = card({ id: "b" });
  assert.equal(startGroupBlockedTitle([failed, fresh]), null);

  const sibling = { ...active, id: "other", ordinal: 2, active: false };
  const title = (summary: SessionSummary) =>
    startGroupBlockedTitle([
      { ...failed, sessionSummaries: [active, summary] },
      fresh,
    ]);
  const refusal = "A-1 has session history and cannot join a group";
  assert.equal(title(sibling), null);
  assert.equal(title({ ...sibling, branch: "work" }), refusal);
  assert.equal(title({ ...sibling, lost: false }), refusal);
});
