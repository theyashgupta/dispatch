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

test("a parked draft stays in an enabled composer under the session notice", () => {
  for (const parkedNotice of [
    "Parked. A message resumes the session.",
    "Resuming the session",
  ]) {
    const out = render("Check the result", {
      state: { enabled: true, parkedNotice },
    });
    assert.ok(out.includes(parkedNotice));
    assert.ok(out.indexOf(parkedNotice) < out.indexOf("<textarea"));
    assert.match(
      out,
      /<textarea[^>]*aria-label="Message session"[^>]*>Check the result<\/textarea>/,
    );
    assert.doesNotMatch(out, /<textarea[^>]*\sdisabled(?:=|\s|>)/);
  }
});

test("The model and status share one row when the composer wraps", () => {
  const out = render("", {
    model: {
      providers: [],
      selection: { providerId: "claude", modelId: "Default model" },
      disabledReason: null,
      pending: false,
      note: null,
      onOpen: () => undefined,
      onPick: () => undefined,
    },
    status: { label: "Working", tone: "neutral" },
  });
  assert.match(
    out,
    /<div class="flex [^"]*items-center[^"]*"><button[^>]*aria-label="Model:[^"]*Default model"[^>]*>.*?<\/button><span[^>]*><span data-testid="session-lamp"/,
  );
});
