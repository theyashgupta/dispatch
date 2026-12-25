import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageMeta } from "./MessageMeta.js";

test("an old or malformed date leaves a named, focusable copy action", () => {
  for (const at of [undefined, "bad"]) {
    const html = renderToStaticMarkup(
      createElement(MessageMeta, { at, text: "**text**", user: false }),
    );
    assert.doesNotMatch(html, /<time/);
    assert.match(html, /aria-label="Copy answer"/);
    assert.match(html, /group-focus-within/);
    assert.match(html, /pointer-coarse/);
  }
});
