import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { boardSnapshotKeys } from "@/queries/board-snapshot-queries";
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
    const board = useTicketsBoard(DEFAULT_BOARD_KEY, limit);
    if (limit === 50) setLimit(100);
    return board === snapshot ? "loaded" : "blank";
  }

  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  assert.equal(html, "loaded");
});
