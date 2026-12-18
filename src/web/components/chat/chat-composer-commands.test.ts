import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatComposer } from "./ChatComposer.js";

const render = (text: string, over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(ChatComposer, {
      state: { enabled: true },
      pending: false,
      feedback: null,
      onSend: () => Promise.resolve(true),
      preset: { text },
      ...over,
    }),
  );

test("a bare slash prefix opens the menu and links it to the textarea", () => {
  const out = render("/c");
  assert.match(out, /role="listbox"/);
  assert.match(out, /\/clear/);
  assert.match(out, /\/compact/);
  assert.doesNotMatch(out, /\/model</);
  assert.match(out, /aria-activedescendant="[^"]+-option-0"/);
  assert.doesNotMatch(out, /works in the terminal only/);
});

test("a plain draft and a draft with arguments open no menu", () => {
  assert.doesNotMatch(render("hello"), /role="listbox"/);
  assert.doesNotMatch(render("/model opus"), /role="listbox"/);
});

test("an unsupported command shows the terminal line, with the action only when a terminal exists", () => {
  const plain = render("/login now");
  assert.match(plain, /This command works in the terminal only/);
  assert.doesNotMatch(plain, /Open in terminal/);
  const card = render("/login now", { onOpenTerminal: () => undefined });
  assert.match(card, /Open in terminal/);
});

test("a listed command shows no refusal", () => {
  assert.doesNotMatch(render("/clear now"), /terminal only/);
});

test("a refused send shows the terminal action too", () => {
  const out = render("hi", {
    feedback: { text: "This command works in the terminal only", error: true },
    onOpenTerminal: () => undefined,
  });
  assert.match(out, /Open in terminal/);
});

test("a composer marks the field whose text blocks an update reload", () => {
  assert.match(render("hello"), /<textarea[^>]*data-composer/);
});
