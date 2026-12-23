import test from "node:test";
import assert from "node:assert/strict";
import { hasControlByte } from "./control-byte.js";

void test("hasControlByte detects line editor controls but allows newlines and spaces", () => {
  for (const bad of ["\x15touch /tmp/x; #", "\x04", "a\tb", "\x7f", "\x1b[A"]) {
    assert.equal(hasControlByte(bad), true);
  }
  assert.equal(hasControlByte("plain 'text' $(id)\nwith a newline"), false);
  assert.equal(hasControlByte("plain 'text' $(id) with spaces"), false);
});
