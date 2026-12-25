import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPermissionControl } from "./ChatPermissionControl.js";

function render(props: Partial<Parameters<typeof ChatPermissionControl>[0]>) {
  return renderToStaticMarkup(
    createElement(ChatPermissionControl, {
      mode: "auto",
      onChange: () => {},
      ...props,
    }),
  );
}

test("a restricted chat only shows Supervised", () => {
  const html = render({ askOnly: true });
  assert.match(html, /Supervised/);
  assert.doesNotMatch(html, /Auto|Full access/);
});

test("the mode control explains a disabled or failed change", () => {
  const busy = render({ reason: "Finish the turn." });
  assert.match(busy, /disabled/);
  assert.match(busy, /Finish the turn/);
  assert.match(render({ saving: true }), /Saving/);
  assert.match(render({ failed: true }), /Try again/);
});
