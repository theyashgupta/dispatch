import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the pr list shares its live key bindings with chat", () => {
  const source = readFileSync(
    new URL("./use-pr-shortcuts.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /listenForShortcuts\(/);
});
