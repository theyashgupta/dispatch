import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RestartNotice } from "./RestartNotice.js";

test("the action uses the session label and explains a busy refusal", () => {
  const html = renderToStaticMarkup(
    createElement(RestartNotice, {
      agentLabel: "Example",
      feature: "new tools",
      pending: false,
      error: "turn-running",
      onRestart: () => {},
    }),
  );
  assert.match(html, /Restart Example/);
  assert.match(html, /Wait for the turn/);
  assert.match(html, /new tools/);
});
