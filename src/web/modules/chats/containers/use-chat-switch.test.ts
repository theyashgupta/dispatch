import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatDetail } from "../../../../shared/chats.js";
import { ChatContainer } from "./ChatContainer.js";
test("a pending provider is restored from chat detail before the catalog loads", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  const chat: ChatDetail = {
    id: "one",
    title: "Policy",
    folder: "/repo",
    scratch: false,
    state: "idle",
    lastMessageAt: "",
    createdAt: "",
    updatedAt: "",
    cost: 0,
    links: [],
    turnLost: false,
    permissionMode: "skip",
    pendingSwitch: { provider: "codex", modelChoice: { model: "next" } },
  };
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ChatContainer, { chat }),
    ),
  );
  assert.match(html, /Context handoff pending/);
  assert.match(html, /Stay on Claude/);
  assert.match(html, /Reply to Codex/);
  assert.match(html, /Model: Codex next/);
  client.clear();
});
