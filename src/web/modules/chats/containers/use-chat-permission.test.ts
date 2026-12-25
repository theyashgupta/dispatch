import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { transcriptKeys } from "@/queries/transcript-queries";
import { streamKeys } from "@/queries/stream-queries";
import type { ChatDetail } from "../../../../shared/chats.js";
import { DEFAULT_PROVIDER } from "../../../../shared/model-picker.js";
import { ChatContainer } from "./ChatContainer.js";

function render(turn: "running" | "idle", codex = false) {
  const client = new QueryClient();
  const chat: ChatDetail = {
    id: "one",
    folder: "/work",
    scratch: false,
    title: "Test",
    state: turn === "running" ? "working" : "idle",
    permissionMode: codex ? "ask" : "acceptEdits",
    provider: codex ? "codex" : undefined,
    permissionChanges: codex
      ? undefined
      : [{ from: "ask", to: "acceptEdits", at: "2026-01-01T00:00:00Z" }],
    turnLost: false,
    cost: 0,
    createdAt: "",
    updatedAt: "",
    lastMessageAt: "",
    links: [],
  };
  client.setQueryData(transcriptKeys.pages({ chatId: chat.id }, "chat:one"), {
    pages: [
      {
        found: false,
        events: [],
        hasOlder: false,
        format: { unknownCount: 0 },
        generation: "g",
        sessionId: null,
        rev: 1,
      },
    ],
    pageParams: [undefined],
  });
  client.setQueryData(streamKeys.status({ chatId: chat.id }, "chat:one"), {
    alive: true,
    turn,
    requests: [],
    queued: 0,
    notice: null,
    unsent: null,
    terminal: false,
  });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ChatContainer, { chat }),
    ),
  );
}

test("the chat composer uses the stored mode and explains the turn lock", () => {
  assert.match(
    render("idle"),
    /Permissions changed from Supervised to Auto-accept edits/,
  );
  assert.match(render("idle"), /Permissions: Auto-accept edits/);
  assert.match(
    render("running"),
    /Stop the current turn to change the permission mode/,
  );
  assert.doesNotMatch(render("running", true), /Stop the current turn/);
  const html = render("idle", true);
  assert.match(html, /Supervised/);
  assert.equal(html.includes(DEFAULT_PROVIDER.label), false);
});

test("the permission reason sits above the composer and outside its controls", () => {
  const html = render("running");
  const reason = html.indexOf(
    "Stop the current turn to change the permission mode.",
  );
  const input = html.indexOf("data-composer=");
  const button = html.indexOf("Permissions: Auto-accept edits");
  assert.ok(reason >= 0 && reason < input && input < button);
});
