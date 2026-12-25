import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import { DONE_LIMIT_MAX } from "../../../../shared/done-limit.js";
import {
  boardSnapshotKeys,
  boardSnapshotQueryOptions,
} from "@/queries/board-snapshot-queries";
import { TicketsPage } from "./TicketsContainer.js";
import { useTicketsBoard } from "./use-tickets-board.js";

test("a failed Load more keeps the last Tickets snapshot mounted", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false } },
  });
  const snapshot = { boardKey: DEFAULT_BOARD_KEY, syncedAt: null, cards: [] };
  client.setQueryData(
    boardSnapshotKeys.detail(DEFAULT_BOARD_KEY, 50),
    snapshot,
  );
  const queryKey = boardSnapshotKeys.detail(DEFAULT_BOARD_KEY, 100);
  await client.prefetchQuery({
    queryKey,
    retry: false,
    queryFn: () => Promise.reject(new Error("Board request failed")),
  });
  assert.equal(client.getQueryState(queryKey)?.status, "error");

  function Probe() {
    const [limit, setLimit] = useState(50);
    const { board } = useTicketsBoard(DEFAULT_BOARD_KEY, limit, () => {});
    if (limit === 50) setLimit(100);
    return board === snapshot ? "loaded" : "blank";
  }

  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  assert.equal(html, "loaded");
});

function readBoard(client: QueryClient, limit: number, advance: () => void) {
  let result!: ReturnType<typeof useTicketsBoard>;
  function Probe() {
    result = useTicketsBoard(DEFAULT_BOARD_KEY, limit, advance);
    return null;
  }
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  return result;
}

test("a failed background refetch still lets Load more advance", async (t) => {
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  const queryKey = boardSnapshotKeys.detail(DEFAULT_BOARD_KEY, 50);
  const snapshot = { boardKey: DEFAULT_BOARD_KEY, syncedAt: null, cards: [] };
  client.setQueryData(queryKey, snapshot);
  await client.prefetchQuery({
    queryKey,
    queryFn: () => Promise.reject(new Error("Background refetch failed")),
  });
  assert.equal(client.getQueryState(queryKey)?.status, "error");

  const advance = t.mock.fn();
  const result = readBoard(client, 50, advance);
  assert.equal(result.board, snapshot);
  assert.equal(result.loadFailed, false);
  result.onLoadMore();
  assert.equal(advance.mock.callCount(), 1);
});

for (const limit of [100, DONE_LIMIT_MAX]) {
  test(`Load more retries the same limit of ${limit}`, async (t) => {
    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false, retry: false } },
    });
    const options = boardSnapshotQueryOptions(DEFAULT_BOARD_KEY, limit);
    const urls: string[] = [];
    const snapshot = { boardKey: DEFAULT_BOARD_KEY, syncedAt: null, cards: [] };
    t.mock.method(globalThis, "fetch", (url: string) => {
      urls.push(url);
      return Promise.resolve(
        urls.length === 1
          ? new Response("{}", { status: 503 })
          : Response.json(snapshot),
      );
    });
    await client.prefetchQuery(options);
    const advance = t.mock.fn();
    const failed = readBoard(client, limit, advance);
    assert.equal(failed.loadFailed, true);
    failed.onLoadMore();
    assert.equal(advance.mock.callCount(), 0);
    const url = `/api/board?doneLimit=${limit}`;
    assert.deepEqual(urls, [url, url]);
    await client.getQueryCache().find({ queryKey: options.queryKey })?.promise;
    const recovered = readBoard(client, limit, advance);
    assert.equal(recovered.loadFailed, false);
    assert.deepEqual(recovered.board, snapshot);
    if (limit < DONE_LIMIT_MAX) {
      recovered.onLoadMore();
      assert.equal(advance.mock.callCount(), 1);
    }
  });
}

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
