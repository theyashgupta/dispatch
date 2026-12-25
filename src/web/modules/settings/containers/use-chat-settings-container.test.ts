import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("chat settings keeps the browser shortcut available independently of server loading", () => {
  const source = readFileSync(
    new URL("./ChatSettingsContainer.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /<SettingsPanelLayout[^>]*>\s*<SendKeySetting/);
});
