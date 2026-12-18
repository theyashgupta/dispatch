import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaleTabBar } from "./StaleTabBar.js";

function render(draft: boolean, dialog = false) {
  return renderToStaticMarkup(
    createElement(StaleTabBar, { draft, dialog, onReload: () => {} }),
  );
}

test("a safe tab offers Reload", () => {
  const html = render(false);
  assert.match(html, />Reload<\/button>/);
  assert.doesNotMatch(html, /draft|dialog/);
});

test("a draft offers Go to draft and explains when the tab will reload", () => {
  const html = render(true);
  assert.ok(
    html.includes(
      "Dispatch was updated. Send or clear your draft. Then the tab reloads.",
    ),
  );
  assert.match(html, />Go to draft<\/button>/);
  assert.doesNotMatch(html, />Reload</);
});

test("an open dialog takes precedence over a draft and offers no button", () => {
  for (const draft of [false, true]) {
    const html = render(draft, true);
    assert.ok(
      html.includes("Dispatch was updated. Close the dialog to reload."),
    );
    assert.doesNotMatch(html, /<button|Go to draft/);
  }
});
