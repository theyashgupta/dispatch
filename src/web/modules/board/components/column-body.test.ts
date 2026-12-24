import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import {
  DONE_LIMIT_MAX,
  DONE_PAGE_SIZE,
} from "../../../../shared/done-limit.js";
import type { Card } from "../../../../shared/types.js";
import { ColumnBody } from "./ColumnBody.js";

const card: Card = {
  id: "done",
  issueId: "done",
  identifier: "done",
  boardKey: DEFAULT_BOARD_KEY,
  title: "Closed",
  description: null,
  priority: 0,
  updatedAt: "2026-10-01T12:00:00Z",
  column: "done",
};

function renderDone(loaded: number, doneLimit: number) {
  return renderToStaticMarkup(
    createElement(ColumnBody, {
      column: "done",
      cards: Array.from({ length: loaded }, () => card),
      renderCard: () => null,
      doneTotal: DONE_LIMIT_MAX + 1,
      doneLimit,
    }),
  );
}

test("the final Done page shows progress and then hides the button", () => {
  const before = DONE_LIMIT_MAX - DONE_PAGE_SIZE;
  assert.match(renderDone(before, before), /Load \d+ more/);
  assert.match(renderDone(before, DONE_LIMIT_MAX), /disabled[^>]*>Loading…/);
  assert.doesNotMatch(renderDone(DONE_LIMIT_MAX, DONE_LIMIT_MAX), /<button/);
});
