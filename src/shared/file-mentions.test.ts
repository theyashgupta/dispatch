import test from "node:test";
import assert from "node:assert/strict";
import { fileTrigger, insertMention, scorePath } from "./file-mentions.js";

test("mentions begin at a word boundary or after an opening parenthesis", () => {
  for (const prefix of ["", "look ", "\n", "(", "see("]) {
    const text = prefix + "@src";
    assert.deepEqual(fileTrigger(text, text.length), {
      start: prefix.length,
      end: text.length,
      query: "src",
    });
  }
  for (const text of [
    "a@b",
    "@x ",
    "(@x)",
    '@"name"',
    "@x:42",
    "@" + "x".repeat(257),
  ])
    assert.equal(fileTrigger(text, text.length), null);
});
test("a pick replaces the token around the caret and keeps surrounding text", () => {
  const text = "see (@src) now";
  const trigger = fileTrigger(text, 7);
  assert.ok(trigger);
  assert.equal(trigger.query, "s");
  for (const [path, kind, insert] of [
    ["file", "file", "@file "],
    ["a b.txt", "file", '@"a b.txt" '],
    ["src", "directory", "@src/ "],
    ["a b", "directory", '@"a b/" '],
  ] as const) {
    assert.deepEqual(insertMention(text, trigger, { path, kind }), {
      text: "see (" + insert + ") now",
      caret: 5 + insert.length,
    });
  }
});

for (const [text, caret, expected] of [
  ["use @a, then", 6, "use @item , then"],
  ["@alpha.ts!", 2, "@item !"],
  ["@a/b.md.", 2, "@item ."],
  ["@ahello", 2, "@item hello"],
] as const) {
  test(`keeps text outside the mention in ${text}`, () => {
    const trigger = fileTrigger(text, caret);
    assert.ok(trigger);
    assert.equal(
      insertMention(text, trigger, { path: "item", kind: "file" }).text,
      expected,
    );
  });
}

test("a following mention is outside the replacement range", () => {
  const text = "@a@old.ts and more";
  const trigger = fileTrigger(text, 2, text.length);
  assert.ok(trigger);
  assert.equal(
    insertMention(text, trigger, { path: "app.ts", kind: "file" }).text,
    "@app.ts @old.ts and more",
  );
});

test("subsequence score favors early compact matches", () => {
  assert.equal(scorePath("abc", "ac"), 5);
  assert.equal(scorePath("ac", "ac"), 0);
  assert.equal(scorePath("abc", "ca"), null);
});
