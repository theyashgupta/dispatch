import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatComposer } from "./ChatComposer.js";

const html = (stop: { pending: boolean; onStop: () => void } | null) =>
  renderToStaticMarkup(
    createElement(ChatComposer, {
      state: { enabled: true },
      pending: false,
      feedback: null,
      onSend: () => Promise.resolve(true),
      stop,
    }),
  );

test("while a turn runs the Stop button replaces Send and the hint shows", () => {
  const out = html({ pending: false, onStop: () => undefined });
  assert.match(out, /aria-label="Stop"/);
  assert.match(out, /Esc to stop/);
  assert.doesNotMatch(out, /aria-label="Send"/);
});

test("the Esc to stop hint stays hidden below the medium chat width", () => {
  const out = html({ pending: false, onStop: () => undefined });
  const hint = out.match(/<span[^>]*class="([^"]*)"[^>]*>Esc to stop<\/span>/);
  assert.ok(hint);
  const classes = hint[1].split(" ");
  assert.ok(classes.includes("hidden"));
  assert.ok(classes.includes("@md/chat:inline"));
  assert.ok(!classes.includes("@sm/chat:inline"));
});

test("below the medium chat width a spacer reserves an icon button before Stop", () => {
  const out = html({ pending: false, onStop: () => undefined });
  const spacer = out.match(
    /<span([^>]*)><\/span><button[^>]*aria-label="Stop"/,
  );
  assert.ok(spacer);
  assert.match(spacer[1], /aria-hidden="true"/);
  assert.match(spacer[1], /\bsize-8\b/);
  assert.match(spacer[1], /@md\/chat:hidden/);
});

test("an idle composer shows Send and no Stop", () => {
  const out = html(null);
  assert.match(out, /aria-label="Send"/);
  assert.doesNotMatch(out, /aria-label="Stop"|Esc to stop/);
});

test("a pending stop names and disables the button", () => {
  const out = html({ pending: true, onStop: () => undefined });
  assert.match(
    out,
    /<button[^>]*disabled=""[^>]*aria-label="Stopping"|<button[^>]*aria-label="Stopping"[^>]*disabled=""/,
  );
});
