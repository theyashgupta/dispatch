import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SESSION_STATES } from "../../../shared/session-states.js";
import { SessionChat } from "./SessionChat.js";

test("hiding the activity label keeps the composer status", () => {
  const html = renderToStaticMarkup(
    createElement(SessionChat, {
      load: "success",
      found: true,
      events: [{ id: "u", seq: 1, type: "user", text: "Hello" }],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: SESSION_STATES.needs_input,
      activityStatus: null,
      composer: { enabled: true },
      sendPending: false,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: () => Promise.resolve(true),
      live: true,
    }),
  );
  assert.match(html, /role="log"/);
  assert.doesNotMatch(html, /Needs input[\s\S]*<textarea/);
  assert.match(html, /<textarea[\s\S]*Needs input/);
});
