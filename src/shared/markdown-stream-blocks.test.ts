import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { splitMarkdownStreamBlocks } from "./markdown-stream-blocks.js";

void test("blank lines inside fences and loose lists do not end a block", () => {
  const prefix = "Intro\n\n";
  const tail = "~~~ts\ntext\n\ncode";
  assert.deepEqual(splitMarkdownStreamBlocks(prefix + tail), [prefix, tail]);
  assert.deepEqual(splitMarkdownStreamBlocks("- first\n\n- second\n\nNext"), [
    "- first\n\n- second\n\n",
    "Next",
  ]);
  assert.equal(splitMarkdownStreamBlocks("[x][ref]\n\n[ref]: link").length, 1);
});

void test("code and inline punctuation do not invalidate finished blocks", () => {
  const code =
    "~~~ts\n" +
    "let x: { [key: string]: number };\n".repeat(600) +
    "<tag>\n[ref]: url\n~~~\n\n";
  const first = "Inline [key: string]: number and <tag>\n\n";
  assert.deepEqual(splitMarkdownStreamBlocks(first + code + "tail"), [
    first,
    code,
    "tail",
  ]);
  assert.equal(splitMarkdownStreamBlocks("Intro\n\n<tag>\n\nend").length, 1);
});

void test("source attributions have their own paragraph", () => {
  assert.doesNotMatch(
    readFileSync(
      new URL("./markdown-stream-blocks.ts", import.meta.url),
      "utf8",
    ),
    /[^*]\n \* @remarks/,
  );
});
