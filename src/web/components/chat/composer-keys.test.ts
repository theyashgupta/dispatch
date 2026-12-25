import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sendMode,
  requiresModifier,
  submission,
  redirectsKey,
} from "./composer-keys.js";

test("send preference follows the current text, including a trailing line break", () => {
  assert.equal(sendMode("unknown"), "enter");
  assert.equal(requiresModifier("enter", "one\ntwo"), false);
  assert.equal(requiresModifier("mod-enter", "one"), true);
  assert.equal(requiresModifier("mod-enter-multiline", "one"), false);
  assert.equal(requiresModifier("mod-enter-multiline", "one\r"), true);
});
test("queue shifts when the primary shortcut needs a modifier", () => {
  for (const required of [true, false]) {
    assert.equal(
      submission(required, true, { mod: false }),
      required ? null : "send",
    );
    assert.equal(
      submission(required, true, { mod: true }),
      required ? "send" : "queue",
    );
    assert.equal(
      submission(required, true, { mod: true, shiftKey: true }),
      required ? "queue" : null,
    );
    assert.equal(
      submission(required, false, { mod: true, shiftKey: true }),
      null,
    );
    assert.equal(
      submission(required, true, { mod: true, isComposing: true }),
      null,
    );
    assert.equal(submission(required, true, { mod: true, keyCode: 229 }), null);
    assert.equal(
      submission(required, true, { mod: true, repeat: true }),
      required ? "send" : "queue",
    );
  }
});
test("held Enter submits a direct draft when the send key allows it", () => {
  const held = { mod: false, repeat: true };
  assert.equal(submission(false, false, held), "send");
  assert.equal(submission(true, false, held), null);
});
test("only printable typing redirects and request digits stay with the panel", () => {
  for (const key of ["1", "9"]) {
    assert.ok(redirectsKey({ key }, false));
    assert.ok(!redirectsKey({ key }, true));
  }
  for (const key of ["Enter", "Tab", "Dead", "Escape"])
    assert.ok(!redirectsKey({ key }, false));
  assert.ok(!redirectsKey({ key: "x", ctrlKey: true }, false));
  assert.ok(redirectsKey({ key: "🍏" }, false));
});

test("a modifier and Shift only queue while steering, and Alt leaves Enter alone", () => {
  assert.equal(submission(false, false, { mod: true }), "send");
  assert.equal(submission(true, true, { mod: true, altKey: true }), null);
  assert.equal(submission(false, true, { mod: false, shiftKey: true }), null);
});

test("Ctrl on a Mac steers and satisfies a required modifier, but only Command queues", () => {
  const ctrl = { mod: false, ctrlKey: true };
  assert.equal(submission(false, true, ctrl), "send");
  assert.equal(submission(true, true, ctrl), "send");
  assert.equal(submission(true, true, { ...ctrl, shiftKey: true }), null);
  assert.equal(
    submission(true, true, { mod: true, metaKey: true, shiftKey: true }),
    "queue",
  );
});
