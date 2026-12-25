import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TicketLoading } from "../domain/ticket-loading.js";
import { TicketsToolbar } from "./TicketsToolbar.js";

function toolbar(loading: TicketLoading) {
  return renderToStaticMarkup(
    createElement(TicketsToolbar, {
      search: "fix",
      onSearchChange: () => {},
      groupBy: "none",
      onGroupByChange: () => {},
      visibleCount: 3,
      totalCount: 50,
      loading,
      onLoadMore: () => {},
    }),
  );
}

test("the hint replaces the search counter during a fetch", () => {
  const html = toolbar({
    hint: "3 of 50 loaded tickets match",
    button: "Loading…",
  });
  assert.match(html, /3 of 50 loaded tickets match/);
  assert.doesNotMatch(html, /3 of 50 rows/);
  assert.match(html, /disabled[^>]*>Loading…/);
});

test("without a hint the search counter stays visible", () => {
  const html = toolbar({ hint: null, button: null });
  assert.match(html, /3 of 50 rows/);
  assert.doesNotMatch(html, /Load more|Loading…/);
});
