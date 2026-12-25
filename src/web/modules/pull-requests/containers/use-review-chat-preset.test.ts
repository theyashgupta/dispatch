import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { streamKeys } from "@/queries/stream-queries";
import { PrReviewChatContainer } from "./PrReviewChatContainer.js";

test("stream review uses Ask and ignores returned text", () => {
  const client = new QueryClient();
  const session = {
    id: "r",
    state: "live",
    runtime: "stream",
    runs: [],
  } as unknown as PrReviewSession;
  client.setQueryData(streamKeys.status({ reviewId: session.id }, "review:r"), {
    alive: true,
    turn: "idle",
    queued: 0,
    requests: [],
    terminal: false,
    notice: null,
    unsent: "returned",
  });
  function value(
    preset: { text: string } | null,
    shownSession: typeof session = session,
  ) {
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PrReviewChatContainer, {
          session: shownSession,
          run: { costUsd: 0 } as ReviewRun,
          shown: true,
          raiseCap: null,
          gone: null,
          preset,
        }),
      ),
    );
    return /<textarea\b[^>]*>(.*?)<\/textarea>/s.exec(html)?.[1];
  }
  assert.equal(value({ text: "question" }), "question");
  assert.equal(value(null), "");
  assert.equal(
    value(null, { ...session, runtime: "tmux", tmuxSession: "pane" }),
    "returned",
  );
});
