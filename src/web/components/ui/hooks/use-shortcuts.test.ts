import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutScope } from "./use-shortcuts.js";

test("a global chord reaches a portalled chat without widening page shortcuts", () => {
  const field = {
    closest: (selector: string) =>
      selector === "[data-chat-session]" ? {} : null,
  };
  assert.ok(shortcutScope(false, field, "[data-chat-session]"));
  assert.ok(!shortcutScope(false, field));
  assert.ok(!shortcutScope(false, field, "[data-other]"));
  assert.ok(shortcutScope(true, field));
});
