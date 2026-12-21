import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codeLineCount,
  commentRanges,
  compare,
  countComments,
  density,
} from "./check-comment-ratchet.mjs";

const codeLines = (n, prefix = "v") =>
  Array.from(
    { length: n },
    (_, i) => `export const ${prefix}${i} = ${i};`,
  ).join("\n");

test("countComments counts comments, comment lines and code lines", () => {
  const text =
    "// one\nconst a = 1; /* two */\n/**\n * three\n */\nfunction f() {}\n";
  assert.deepEqual(countComments([["a.ts", text]]), {
    comments: 3,
    commentLines: 5,
    codeLines: 2,
    density: 250,
  });
});

test("a comment inside a string is code, and a css comment is not code", () => {
  const files = [
    ["a.ts", 'const s = "// not a comment";\n'],
    ["b.css", "a { color: red; } /* note */\n/* alone */\n"],
  ];
  const count = countComments(files);
  assert.equal(count.comments, 2);
  assert.equal(count.codeLines, 2);
});

test("a multi-line template literal counts every line as code", () => {
  assert.equal(codeLineCount("a.ts", "const t = `a\nb\nc`;\n"), 3);
});

test("commentRanges finds a JSX comment", () => {
  const text = "const x = <div>{/* hi */}</div>;\n";
  assert.equal(commentRanges("a.tsx", text).length, 1);
});

test("density rounds to 2 places and handles no code", () => {
  assert.equal(density(1, 3), 33.33);
  assert.equal(density(5, 0), 0);
});

test("compare fails above the stored density and notes a lower one", () => {
  const base = { density: 2 };
  assert.deepEqual(compare({ density: 2.01 }, base), {
    up: true,
    lower: false,
  });
  assert.deepEqual(compare({ density: 2 }, base), { up: false, lower: false });
  assert.deepEqual(compare({ density: 1.99 }, base), {
    up: false,
    lower: true,
  });
});

test("more code with one reason comment passes and a comment-only change fails", () => {
  const before = `/** a\n * b\n * c\n * d */\n${codeLines(200)}`;
  const base = countComments([["a.ts", before]]);
  assert.equal(base.density, 2);
  const grown = `${before}\n/** A reason. */\n${codeLines(100, "w")}`;
  assert.equal(compare(countComments([["a.ts", grown]]), base).up, false);
  const noisy = `${before}\n/** A restatement. */\n/** Another. */\n${codeLines(2, "w")}`;
  assert.equal(compare(countComments([["a.ts", noisy]]), base).up, true);
});
