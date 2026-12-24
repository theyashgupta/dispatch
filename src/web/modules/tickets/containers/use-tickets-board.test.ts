import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { DONE_LIMIT_MAX } from "../../../../shared/done-limit.js";
import {
  boardSnapshotKeys,
  boardSnapshotQueryOptions,
} from "@/queries/board-snapshot-queries";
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
