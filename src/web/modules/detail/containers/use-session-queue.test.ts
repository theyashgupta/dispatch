import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Card } from "../../../../shared/types.js";
import { SessionChatContainer } from "./SessionChatContainer.js";

function render(over: Partial<Card>, notice?: string) {
  const client = new QueryClient();
  const card = {
    id: "card",
    activeSessionId: "current",
    sessionRuntime: "stream",
    sessionSummaries: [
      {
        active: true,
        id: "current",
        agentLabel: "Codex",
        ordinal: 1,
        createdAt: "",
        updatedAt: "",
        lost: false,
      },
    ],
    ...over,
  } as Card;
  client.setQueryData(
    ["chat-queue", card.id],
    ["current", "earlier"].map((sessionId) => ({
      id: sessionId,
      sessionId,
      ownerId: card.id,
      state: "failed",
      reason: "unknown",
      files: [],
      text: "Draft for " + sessionId,
    })),
  );
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(SessionChatContainer, {
        card,
        notice,
        active: true,
        resuming: false,
        onDraftChange() {},
        onOpenTerminal() {},
      }),
    ),
  );
  client.clear();
  return html;
}

test("a stream card keeps its queue when the composer is unavailable", () => {
  for (const html of [
    render({}),
    render({}, "Resume this session"),
    render({ sessionLost: true }),
    render({ tmuxSession: "open" }),
    render({ paused: { by: "user", sessionId: "current", pids: [], at: "" } }),
  ]) {
    assert.match(html, /Draft for current/);
    assert.match(html, /Draft for earlier/);
    assert.match(html, /another session/);
    assert.match(html, /Codex possibly has this message/);
    assert.doesNotMatch(html, /Claude/);
  }
  assert.doesNotMatch(
    render({ sessionRuntime: undefined, tmuxSession: "pane" }),
    /Draft for/,
  );
});
