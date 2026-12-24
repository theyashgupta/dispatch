import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TicketsList } from "./TicketsList.js";

function emptyList(partial: boolean, searching: boolean, totalCount: number) {
  return renderToStaticMarkup(
    createElement(TicketsList, {
      totalCount,
      searching,
      partial,
      linearEnabled: false,
      groupBy: "none",
      visibleRows: [],
      groups: [],
      renderRow: () => null,
      onClearSearch: () => {},
      onOpenSettings: () => {},
    }),
  );
}

test("a partial list leaves the explanation to the toolbar", () => {
  assert.equal(emptyList(true, false, 0), "");
  for (const total of [0, 5]) {
    const html = emptyList(true, true, total);
    assert.match(html, /Clear filter/);
    assert.doesNotMatch(html, /No .*tickets|tickets-connect|Load more/);
  }
});

test("complete lists retain the connect and no-match states", () => {
  assert.match(emptyList(false, false, 0), /tickets-connect/);
  assert.match(emptyList(false, true, 5), /No tickets match/);
});
