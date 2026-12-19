import assert from "node:assert/strict";
import test from "node:test";
import { typedLine } from "./claude-pane-input.js";

void test("typedLine replaces runs of control characters before trimming", () => {
  assert.equal(typedLine("\t hello\r\nworld\u0000"), "hello world");
});
