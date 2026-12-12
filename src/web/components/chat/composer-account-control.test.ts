import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComposerState } from "../../../shared/composer-state.js";
import { ChatComposer } from "./ChatComposer.js";
import {
  ComposerAccountControl,
  type ComposerAccount,
} from "./ComposerAccountControl.js";

const account: ComposerAccount = {
  options: [
    { id: "a1", name: "Default", disabledReason: null },
    { id: "a2", name: "Team", disabledReason: null },
    { id: "a3", name: "ex***@example.com", disabledReason: "Signed out" },
  ],
  selectedId: "a2",
  selectedName: "Team",
  pending: false,
  notes: [],
  onPick: () => undefined,
};

const html = (over: Partial<ComposerAccount> = {}) =>
  renderToStaticMarkup(
    createElement(ComposerAccountControl, { account: { ...account, ...over } }),
  );

test("the trigger is a small ghost button that names the account", () => {
  const out = html();
  assert.match(out, /aria-label="Account: Team"/);
  assert.match(out, /data-variant="ghost"/);
  assert.match(out, /data-size="sm"/);
  assert.match(out, />Team<\/span>/);
});

test("the closed trigger shows no other account", () => {
  assert.doesNotMatch(html(), /Default|example\.com/);
});

test("a removed account reads as removed", () => {
  assert.match(
    html({ selectedId: "gone", selectedName: "Removed account" }),
    /aria-label="Account: Removed account"/,
  );
});

const composer = (state: ComposerState) =>
  renderToStaticMarkup(
    createElement(ChatComposer, {
      state,
      pending: false,
      feedback: null,
      onSend: () => Promise.resolve(true),
      account: {
        ...account,
        notes: [
          { text: "Moves to Default after this turn.", error: false },
          { text: "Couldn't change the account. Try again.", error: true },
        ],
      },
    }),
  );

test("the composer shows the account control and its notes, also with the input locked", () => {
  for (const state of [
    { enabled: true } as const,
    { enabled: false, reason: "Session stopped", permission: false } as const,
  ]) {
    const out = composer(state);
    assert.match(out, /aria-label="Account: Team"/);
    assert.match(out, /role="status"[^>]*>Moves to Default after this turn\.</);
    assert.match(
      out,
      /role="alert"[^>]*>Couldn&#x27;t change the account\. Try again\.</,
    );
  }
});

test("the composer has no account control without an account", () => {
  const out = renderToStaticMarkup(
    createElement(ChatComposer, {
      state: { enabled: true },
      pending: false,
      feedback: null,
      onSend: () => Promise.resolve(true),
    }),
  );
  assert.doesNotMatch(out, /Account:/);
});

test("the trigger is disabled with a spinner while its request runs", () => {
  const out = html({ pending: true });
  assert.match(out, /<button[^>]*disabled=""/);
  assert.match(out, /animate-spin/);
  assert.doesNotMatch(html(), /disabled=""|animate-spin/);
});
