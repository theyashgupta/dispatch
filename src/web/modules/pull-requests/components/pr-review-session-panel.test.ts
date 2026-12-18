import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrReviewSessionPanel } from "./PrReviewSessionPanel.js";

function clearButton(disabledReason: string | null) {
  const markup = renderToStaticMarkup(
    createElement(PrReviewSessionPanel, {
      status: "Stopped at the spend cap",
      tone: "warning",
      live: true,
      stopping: false,
      onStop: () => undefined,
      onClose: () => undefined,
      clear: {
        disabledReason,
        pending: false,
        onRequest: () => undefined,
        confirm: null,
      },
      children: null,
    }),
  );
  const button = markup.match(/<button[^>]*aria-label="Clear context"[^>]*>/);
  assert.ok(button, "Clear context needs an accessible name in icon mode");
  return button[0];
}

test("Clear context has a title when enabled", () => {
  const button = clearButton(null);
  assert.match(button, /title="Clear context"/);
  assert.doesNotMatch(button, / disabled=/);
});

test("Clear context keeps its name and explains why it is disabled", () => {
  const button = clearButton("Wait for the review to finish");
  assert.match(button, /title="Wait for the review to finish"/);
  assert.match(button, / disabled=""/);
});
