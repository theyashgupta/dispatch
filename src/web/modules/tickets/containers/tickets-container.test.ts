import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import { TicketsPage } from "./TicketsContainer.js";

function renderTickets(loadFailed: boolean) {
  const parent: Card = {
    id: "parent",
    issueId: "parent",
    identifier: "parent",
    boardKey: DEFAULT_BOARD_KEY,
    title: "Group",
    description: null,
    priority: 0,
    updatedAt: "2026-10-01T12:00:00Z",
    column: "done",
    memberIds: ["child"],
  };
  return renderToStaticMarkup(
    createElement(TicketsPage, {
      board: {
        boardKey: DEFAULT_BOARD_KEY,
        syncedAt: null,
        cards: [
          parent,
          { ...parent, id: "child", groupId: parent.id, memberIds: [] },
          { ...parent, id: "open", column: "todo", memberIds: [] },
        ],
        ticketCount: 3,
        doneCounts: { total: 2, awaiting: 0, cleaned: 2 },
      },
      doneLimit: 2,
      loadFailed,
      selectedCardId: null,
      onSelectCard: () => {},
      onStartRequest: () => {},
      onLoadMore: () => {},
      onMoveCard: () => Promise.resolve(),
      onNotice: () => {},
    }),
  );
}

test("only top-level Done cards fill the requested window", () => {
  const html = renderTickets(false);
  assert.match(html, /2 of 3 tickets loaded/);
  assert.match(html, / disabled=[^>]*>Loading…/);
});

test("a failed fetch keeps the rows and hint with an enabled Load more", () => {
  const html = renderTickets(true);
  assert.match(html, /ticket-row-child/);
  assert.match(html, /2 of 3 tickets loaded/);
  const button = html.match(/<button[^>]*>Load more<\/button>/);
  assert.ok(button);
  assert.doesNotMatch(button[0], / disabled=/);
});
