import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { accountsKeys } from "@/queries/accounts-queries";
import { boardListKeys } from "@/queries/board-list-queries";
import { useStartAccount } from "./use-start-account.js";

test("card and review starts use only Claude accounts when Codex is ready", () => {
  const client = new QueryClient();
  client.setQueryData(["providers", "codex", "account"], {
    state: "ready",
    version: null,
  });
  const ids = ["default", "team"];
  client.setQueryData(accountsKeys.list, {
    accounts: ids.map((id) => ({ id, displayName: id, state: "available" })),
  });
  client.setQueryData(boardListKeys.list, { boards: [] });
  function Probe() {
    const card = useStartAccount(DEFAULT_BOARD_KEY, undefined, false, () => {});
    const review = useStartAccount(
      DEFAULT_BOARD_KEY,
      undefined,
      false,
      () => {},
      { account: undefined },
    );

    for (const view of [card.view, review.view])
      assert.deepEqual(
        view.options.map((option) => option.id),
        ids,
      );
    return null;
  }
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  client.clear();
});
