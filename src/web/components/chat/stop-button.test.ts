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

test("an idle composer shows Send and no Stop", () => {
  const out = html(null);
  assert.match(out, /aria-label="Send"/);
  assert.doesNotMatch(out, /aria-label="Stop"|Esc to stop/);
});

test("a pending stop disables the button", () => {
  const out = html({ pending: true, onStop: () => undefined });
  assert.match(
    out,
    /<button[^>]*disabled=""[^>]*aria-label="Stop"|<button[^>]*aria-label="Stop"[^>]*disabled=""/,
  );
});
