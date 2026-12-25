import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("the shortcut dialog shows Shift between the modifier and the key", () => {
  const source = readFileSync(
    new URL("./CheatSheet.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /MOD_KEY\}<\/Kbd>[\s\S]*row.shift.*<Kbd>Shift<\/Kbd>[\s\S]*row.key.toUpperCase/,
  );
});
