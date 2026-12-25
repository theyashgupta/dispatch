import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatHandoff } from "./ChatHandoff.js";

test("the usage shortcut requires a ready alternative and yields to a saved pick", () => {
  const render = (limited: boolean, ready: boolean, pending = false) =>
    renderToStaticMarkup(
      createElement(ChatHandoff, {
        from: "Claude",
        to: "Codex",
        pending,
        limited,
        ready,
        onPick: () => {},
        disabledReason: undefined,
      }),
    );
  assert.equal(render(false, true), "");
  assert.equal(render(true, false), "");
  assert.match(render(true, true), /Continue on Codex/);
  const saved = render(true, false, true);
  assert.match(saved, /Context handoff pending.*Claude.*Codex/s);
  assert.doesNotMatch(saved, /Continue on/);
});

test("the shortcut and cancel button explain why they cannot be used", () => {
  for (const pending of [true, false]) {
    const out = renderToStaticMarkup(
      createElement(ChatHandoff, {
        from: "Codex",
        to: "Claude",
        limited: true,
        ready: true,
        pending,
        onPick: () => {},
        disabledReason: "Answer the open request first.",
      }),
    );
    assert.match(out, /disabled/);
    assert.match(out, /Answer the open request first/);
  }
});
