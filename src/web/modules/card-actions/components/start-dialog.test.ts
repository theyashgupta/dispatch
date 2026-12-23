import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewFields } from "./StartDialog.js";

test("the review row has a visible field label only when the pickers are present", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewFields, { fields: "Pickers" }),
  );
  assert.match(html, /data-slot="field-label"[^>]*>Model and effort</);
  assert.match(html, /Pickers/);
  assert.equal(
    renderToStaticMarkup(createElement(ReviewFields, { fields: null })),
    "",
  );
});
