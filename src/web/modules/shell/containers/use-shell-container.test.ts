import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("New chat uses the sidebar destination without an existing chat id", () => {
  const source = readFileSync(
    new URL("./ShellContainer.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /"meta\+shift\+o": \(\) => navigate\("chat"\)/);
});
