import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CopyButtonControl } from "./CopyButton.js";

test("only the polite status contains copy feedback", () => {
  for (const status of [null, "Copied", "Copy failed"] as const) {
    const html = renderToStaticMarkup(
      createElement(CopyButtonControl, {
        label: "Copy code",
        status,
        onCopy: () => {},
      }),
    );
    assert.match(
      html,
      /<button [^>]*aria-label="Copy code"[^>]*><svg [^>]*aria-hidden="true"[^>]*>.*?<\/svg><\/button>/,
    );
    assert.equal(html.match(/role="status"|aria-live=/g)?.length, 1);
    assert.ok(
      html.includes(
        `<span role="status" class="sr-only">${status ?? ""}</span>`,
      ),
    );
    assert.ok(
      html.endsWith(
        `</svg></button><span role="status" class="sr-only">${status ?? ""}</span>`,
      ),
    );
  }
});

test("message controls keep failure feedback in the row", () => {
  for (const label of ["Copy answer", "Copy message"] as const) {
    const html = renderToStaticMarkup(
      createElement(CopyButtonControl, {
        label,
        status: "Copy failed",
        onCopy: () => {},
      }),
    );
    assert.ok(html.includes('aria-label="' + label + '"'));
    assert.match(html, /<button [^>]*class="[^"]*\bsize-6\b/);
    assert.match(html, /Copy failed/);
    assert.doesNotMatch(html, /absolute/);
  }
});
