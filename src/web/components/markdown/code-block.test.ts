import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./Markdown.js";

test("headers keep long languages separate from two tab stops and start unwrapped", () => {
  for (const language of ["", "js", "long".repeat(100)]) {
    const html = renderToStaticMarkup(
      createElement(Markdown, {
        source: "~~~" + language + "\nlet n = 2\n~~~",
      }),
    );
    const header = html.split("<pre")[0] ?? "";
    assert.match(header, /class="[^"]*\brelative\b/);
    assert.equal(header.match(/<button /g)?.length, 2);
    assert.match(header, /aria-label="Wrap lines"/);
    assert.match(header, /aria-pressed="false"/);
    assert.match(header, /aria-label="Copy code"/);
    if (language) assert.ok(header.includes(">" + language + "<"));
    else assert.doesNotMatch(header, /plaintext|undefined/);
  }
});
