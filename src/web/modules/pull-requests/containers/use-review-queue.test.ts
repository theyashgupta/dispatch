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

test("review cap controls follow the stored reason even on reload", () => {
  for (const [state, reason, capped] of [
    ["held", "cap-reached", true],
    ["failed", "the spend cap was reached", true],
    ["failed", "unknown", false],
    ["held", "restart", false],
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
    } as unknown as PrReviewSession;
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PrReviewChatContainer, {
          session,
          run: { costUsd: 0, capUsd: 3 } as ReviewRun,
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
