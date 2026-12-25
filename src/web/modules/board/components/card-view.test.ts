import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import { CardView } from "./CardView.js";

void test("a parked card offers another session instead of a parked lamp after terminal loss", () => {
  for (const sessionLost of [false, true]) {
    const card: Card = {
      id: "c",
      issueId: "c",
      boardKey: DEFAULT_BOARD_KEY,
      identifier: "LOCAL-1",
      title: "Search",
      description: null,
      priority: 0,
      updatedAt: "2026-10-14T00:00:00Z",
      column: "in_progress",
      state: "released",
      activeSessionId: "s",
      workspacePath: "/workspace",
      sessionLost,
      tmuxSession: sessionLost ? undefined : "term",
    };
    const render = (changes: Partial<Card> = {}) =>
      renderToStaticMarkup(
        createElement(CardView, {
          card: { ...card, ...changes },
          selected: false,
          showDot: false,
          showGone: false,
          hover: false,
        }),
      );
    const html = render();
    if (sessionLost) {
      assert.doesNotMatch(html, />Parked</);
      assert.match(html, /Session lost/);
      assert.match(html, /Start another session<\/button>/);
      assert.doesNotMatch(html, /Resume<\/button>/);
      assert.match(render({ claudeSessionId: "saved" }), /Resume<\/button>/);
      assert.match(render({ workspacePath: undefined }), /Restart<\/button>/);
      for (const change of [
        { column: "done" },
        { column: "inbox" },
        { groupId: "group" },
        { paused: { by: "user", at: "", sessionId: "s", pids: [] } },
        { provisioningStep: "worktree" },
      ] satisfies Partial<Card>[]) {
        assert.doesNotMatch(
          render(change),
          /Start another session|Resume<\/button>/,
        );
      }
    } else {
      assert.doesNotMatch(html, /Start another session/);
      assert.match(html, />Parked</);
      assert.doesNotMatch(html, /Session lost/);
    }
    assert.equal(card.column, "in_progress");
  }
});
