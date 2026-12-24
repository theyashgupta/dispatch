import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StreamStatus } from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import { streamKeys } from "@/queries/stream-queries";
import { SessionChatContainer } from "./SessionChatContainer.js";

function renderChat(over: Partial<Card> = {}, statusSession = "session") {
  const sessionId = "session";
  const card = {
    id: "card",
    activeSessionId: sessionId,
    sessionRuntime: "stream",
    ...over,
  } as Card;
  const status: StreamStatus = {
    sessionId: statusSession,
    alive: true,
    turn: "idle",
    queued: 0,
    requests: [],
    terminal: false,
    notice: null,
    unsent: "Check the queued change",
  };
  const client = new QueryClient();
  client.setQueryData(streamKeys.status(card.id, sessionId), status);
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(SessionChatContainer, {
        card,
        active: true,
        resuming: false,
        onDraftChange: () => {},
        onOpenTerminal: () => {},
      }),
    ),
  );
  const textarea = /<textarea\b[^>]*>(.*?)<\/textarea>/s.exec(html);
  return { textarea, status };
}

test("card chat shows the active session's unsent text in the composer", () => {
  const { textarea, status } = renderChat();
  assert.ok(textarea);
  assert.equal(textarea[1], status.unsent);
});

test("card chat ignores a reply for another session", () => {
  const { textarea } = renderChat({}, "other");
  assert.ok(textarea);
  assert.equal(textarea[1], "");
});

test("a terminal card ignores cached stream text", () => {
  const { textarea } = renderChat({
    sessionRuntime: undefined,
    tmuxSession: "terminal",
  });
  assert.ok(textarea);
  assert.equal(textarea[1], "");
});

test("a parked card ignores cached stream text", () => {
  const { textarea } = renderChat({
    sessionRuntime: undefined,
    state: "released",
  });
  assert.ok(textarea);
  assert.equal(textarea[1], "");
});
