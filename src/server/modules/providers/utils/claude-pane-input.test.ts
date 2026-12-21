import assert from "node:assert/strict";
import test from "node:test";
import { pastedText, typedLine } from "./claude-pane-input.js";

void test("typedLine replaces runs of control characters before trimming", () => {
  assert.equal(typedLine("\t hello\r\nworld\u0000"), "hello world");
});

void test("pastedText preserves tabs and line feeds and strips terminal controls", () => {
  assert.equal(
    pastedText(" a\r\nb\rc\n\t\u001b[201~\u0000\u007f\u009b "),
    " a\nb\nc\n\t[201~ ",
  );
});
