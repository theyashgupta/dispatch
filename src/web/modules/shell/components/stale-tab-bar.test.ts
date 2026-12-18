import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaleTabBar } from "./StaleTabBar.js";

test("the reload action explains draft protection", () => {
  for (const draft of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(StaleTabBar, { draft, onReload: () => {} }),
    );
    assert.match(html, /Reload/);
    assert.equal(html.includes("Send or clear your draft"), draft);
  }
});
