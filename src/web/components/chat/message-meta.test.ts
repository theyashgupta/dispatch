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

test("both message types reserve one compact row and expose the full date to screen readers", () => {
  for (const user of [true, false]) {
    const html = renderToStaticMarkup(
      createElement(MessageMeta, {
        at: "2025-03-05T12:31:00",
        text: "Hello",
        user,
      }),
    );
    const row = html.split(">")[0];
    assert.match(row, /\bh-6\b/);
    assert.doesNotMatch(row, /\b(?:mt|mb|my|gap-y)-/);
    assert.match(row, /opacity-0/);
    assert.doesNotMatch(html, /<time [^>]*aria-label=/);
    assert.match(html, /<time [^>]*class="[^"]*\brelative\b/);
    const clock = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(2025, 2, 5, 12, 31));
    assert.ok(
      html.includes(
        `<span aria-hidden="true">${clock}</span><span class="sr-only">${clock}, 5th March 2025</span></time>`,
      ),
    );
  }
});
