import { pickerProviders } from "../../../../shared/model-picker.js";
import type { SessionModelState } from "../../../../shared/session-model.js";
import { modelKeys } from "@/queries/stream-queries";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Card } from "../../../../shared/types.js";
import { SessionChatContainer } from "./SessionChatContainer.js";

const model: SessionModelState = {
  model: null,
  effort: null,
  options: [],
  source: "settings",
  busy: false,
};

function render(runtime: "tmux" | "stream", launchVersion?: string) {
  const card = {
    id: "card",
    activeSessionId: "session",
    tmuxSession: "live",
    sessionRuntime: runtime,
    sessions: [{ id: "session", runtime, tmuxSession: "live", launchVersion }],
  } as Card;
  const client = new QueryClient();
  client.setQueryData(modelKeys.session(card.id, "session"), model);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(SessionChatContainer, {
        card,
        active: true,
        onOpenTerminal: () => {},
      }),
    ),
  );
}

test("an old terminal shows a restart action alongside the usable composer", () => {
  const html = render("tmux");
  assert.match(html, /Restart the session/);
  assert.match(html, /<textarea/);
  assert.ok(html.includes(`Restart ${pickerProviders(model)[0]?.label}`));
  assert.doesNotMatch(render("stream"), /Restart the session/);
  assert.doesNotMatch(render("tmux", "4.18.0"), /Restart the session/);
});
