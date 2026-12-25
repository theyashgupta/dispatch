import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChatPermissionControl,
  ChatPermissionStatus,
} from "./ChatPermissionControl.js";

function render(props: Partial<Parameters<typeof ChatPermissionControl>[0]>) {
  return renderToStaticMarkup(
    createElement(ChatPermissionControl, {
      mode: "auto",
      onChange: () => {},
      ...props,
    }),
  );
}

test("narrow chats keep the mode accessible and show only its icon", () => {
  const html = render({ mode: "acceptEdits" });
  assert.match(html, /aria-label="Permissions: Auto-accept edits"/);
  assert.match(
    html,
    /<span class="[^"]*@max-md\/chat:sr-only">Auto-accept edits<\/span>/,
  );
  assert.match(html, /<svg [^>]*@max-md\/chat:hidden/);
});

test("a restricted chat only shows Supervised", () => {
  const html = render({ askOnly: true });
  assert.match(html, /Supervised/);
  assert.doesNotMatch(html, /Auto|Full access/);
});

test("the disabled mode control leaves the message outside the row", () => {
  const busy = render({ disabled: true });
  assert.match(busy, / disabled=""/);
  assert.doesNotMatch(busy, /role="(?:status|alert)"/);
});

test("permission feedback announces progress, reasons and failures", () => {
  const status = (props: Parameters<typeof ChatPermissionStatus>[0]) =>
    renderToStaticMarkup(createElement(ChatPermissionStatus, props));
  assert.equal(status({}), "");
  assert.match(
    status({ reason: "Finish the turn." }),
    /role="status".*Finish the turn/,
  );
  assert.match(status({ saving: true }), /role="status".*Saving permissions…/);
  assert.match(status({ failed: true }), /role="alert".*Try again/);
  assert.match(
    status({ failed: true, errorCode: "messages-waiting" }),
    /Wait for the messages/,
  );
  assert.match(
    status({ failed: true, errorCode: "turn-running" }),
    /Stop the current turn/,
  );
  assert.match(
    status({ failed: true, errorCode: "model-pending" }),
    /model change/,
  );
  assert.match(status({ failed: true, errorCode: "other" }), /Try again/);
  assert.match(
    status({ failed: true, errorCode: "background-work" }),
    /Wait for background work to finish/,
  );
});

test("an unknown saved value shows Supervised", () => {
  const props = {};
  Reflect.set(props, "mode", "unexpected");
  assert.match(render(props), /Permissions: Supervised/);
});
