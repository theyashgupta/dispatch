import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { PrReviewChatContainer } from "./PrReviewChatContainer.js";

test("review cap controls follow the current run across a restart and a raise", () => {
  for (const [state, reason, status, costUsd, capUsd, turnCostUsd, capped] of [
    ["held", "restart", "capped", 2, 3, 0, true],
    ["held", "restart", "done", 3, 3, 0, true],
    ["failed", "unknown", "done", 4, 3, 0, true],
    ["held", "restart", "running", 2, 3, 1, true],
    ["held", "cap-reached", "done", 3, 6, 0, false],
    ["failed", "the spend cap was reached", "running", 3, 6, 0, false],
  ] as const) {
    const client = new QueryClient();
    client.setQueryData(
      ["chat-queue", "r"],
      [
        {
          id: "row",
          sessionId: "review:r",
          ownerId: "r",
          state,
          reason,
          text: "Check the migration",
          files: [],
        },
      ],
    );
    const session = {
      id: "r",
      state: "live",
      runtime: "stream",
      agentLabel: "Codex",
      runs: [],
      turnCostUsd,
    } as unknown as PrReviewSession;
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PrReviewChatContainer, {
          session,
          run: { status, costUsd, capUsd } as ReviewRun,
          shown: true,
          raiseCap: "Raise cap",
          gone: null,
          preset: null,
        }),
      ),
    );
    assert.match(html, /Check the migration/);
    assert.equal(html.includes("Raise cap"), capped);
    assert.doesNotMatch(html, /Claude/);
    client.clear();
  }
});
