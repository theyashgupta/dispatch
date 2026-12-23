import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrReviewModelFields } from "./PrReviewModelFields.js";

test("the review fields label the model and effort", () => {
  const html = renderToStaticMarkup(
    createElement(PrReviewModelFields, {
      model: "claude-sonnet-5-5",
      effort: "low",
      onModelChange: () => undefined,
      onEffortChange: () => undefined,
    }),
  );
  assert.match(html, /aria-label="Model"/);
  assert.match(html, /aria-label="Effort"/);
});
