import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { PanelHeader } from "./PanelHeader.js";

void test("the panel header shows Parked even in the narrow layout", () => {
  for (const narrowPanel of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(PanelHeader, {
        card: {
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
          tmuxSession: "term",
        },
        narrowPanel,
        takeover: narrowPanel,
        docked: false,
        fullscreen: false,
        chatFocus: true,
        detailsExpanded: false,
        onToggleDetails: () => undefined,
        onToggleFullscreen: () => undefined,
        onClose: () => undefined,
        onOpenEditor: () => undefined,
        onMove: () => undefined,
      }),
    );
    assert.match(html, />Parked</);
  }
});
