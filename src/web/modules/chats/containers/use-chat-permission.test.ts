import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
    turnLost: false,
    cost: 0,
    createdAt: "",
    updatedAt: "",
    lastMessageAt: "",
    links: [],
  };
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
  assert.match(render("idle"), /Permissions: Auto-accept edits/);
  assert.match(
    render("running"),
    /Stop the current turn to change the permission mode/,
  );
  const html = render("idle", true);
  assert.match(html, /Supervised/);
  assert.equal(html.includes(DEFAULT_PROVIDER.label), false);
});
