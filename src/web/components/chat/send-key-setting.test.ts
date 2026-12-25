import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SendKeySetting } from "./SendKeySetting.js";
test("the send key control has an accessible name and explains new lines", () => {
  const html = renderToStaticMarkup(createElement(SendKeySetting));
  assert.match(html, /aria-label="Send key"/);
  assert.match(html, /Shift\+Enter/);
});
