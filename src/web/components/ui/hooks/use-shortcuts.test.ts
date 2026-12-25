import assert from "node:assert/strict";
import { test } from "node:test";
import {
  shortcutScope,
  shortcutClaimed,
  listenForShortcuts,
} from "./use-shortcuts.js";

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

test("only active page bindings claim typing, including a held key", (t) => {
  const tab = new EventTarget();
  Object.assign(globalThis, { window: tab });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  let enabled = true;
  const claims: boolean[] = [];
  window.addEventListener("keydown", (event) => {
    claims.push(shortcutClaimed(event));
  });
  const release = listenForShortcuts((event) =>
    enabled && event.key === "k"
      ? { key: "k", label: "Keep", run: () => undefined }
      : null,
  );
  const press = (key: string) =>
    tab.dispatchEvent(
      Object.assign(new Event("keydown"), { key, repeat: true }),
    );
  press("k");
  press("z");
  enabled = false;
  press("k");
  enabled = true;
  release();
  press("k");
  assert.deepEqual(claims, [true, false, false, false]);
});
