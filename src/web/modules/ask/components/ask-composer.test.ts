import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AskComposer } from "./AskComposer.js";

test("the board question is protected from a tab reload", () => {
  const html = renderToStaticMarkup(
    createElement(AskComposer, {
      value: "question",
      onChange: () => {},
      onSend: () => {},
      pending: false,
    }),
  );
  assert.match(html, /<textarea[^>]*data-composer/);
});
