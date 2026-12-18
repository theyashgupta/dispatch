import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import { CardView } from "./CardView.js";

void test("a parked card offers Resume instead of a parked lamp after terminal loss", () => {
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
    const html = renderToStaticMarkup(
      createElement(CardView, {
        card,
        selected: false,
        showDot: false,
        showGone: false,
        hover: false,
      }),
    );
    if (sessionLost) {
      assert.doesNotMatch(html, />Parked</);
      assert.match(html, /Session lost/);
      assert.match(html, /Resume<\/button>/);
    } else {
      assert.match(html, />Parked</);
      assert.doesNotMatch(html, /Session lost/);
    }
    assert.equal(card.column, "in_progress");
  }
});
