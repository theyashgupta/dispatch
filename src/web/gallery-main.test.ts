import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the chat gallery has direct links for running work, finished work and tool activity", () => {
  const gallery = readFileSync(
    new URL("./gallery-main.tsx", import.meta.url),
    "utf8",
  );
  for (const hash of ["#chat-running", "#chat-finished", "#chat-tool"])
    assert.ok(gallery.includes(hash), hash);
});
