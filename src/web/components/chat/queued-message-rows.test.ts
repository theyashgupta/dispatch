import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueuedMessages } from "./QueuedMessages.js";

test("a different card session offers removal without sending", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(
    createElement(QueuedMessages, {
      sessionId: "new",
      rows: [
        {
          ownerId: "card",
          sessionId: "old",
          id: "1",
          position: 1,
          rev: 1,
          state: "held",
          text: "Draft",
          files: [],
          reason: "restart",
          holdId: "hold",
        },
      ],
      onSend: noop,
      onRemove: noop,
      onSendQueue: noop,
      onCopy: noop,
      onFocusComposer: noop,
    }),
  );
  assert.match(html, /another session/);
  assert.match(html, /Remove/);
  assert.doesNotMatch(html, /Send queue|Send now/);
});

test("a queue read reports progress, recovery and an empty result separately", () => {
  const noop = () => {};
  const render = (loading: boolean, readError: boolean) =>
    renderToStaticMarkup(
      createElement(QueuedMessages, {
        rows: [],
        loading,
        readError,
        onRetry: noop,
        onSend: noop,
        onRemove: noop,
        onSendQueue: noop,
        onCopy: noop,
        onFocusComposer: noop,
      }),
    );
  assert.match(render(true, false), /Loading queued messages/);
  assert.match(render(false, true), /could not read the queue.*Try again/);
  assert.equal(render(false, false), "");
});
