import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReviewPayload,
  findingCode,
  findingHunk,
  rightSideLines,
  splitFindings,
} from "./pr-review-post.js";

const PATCH = [
  "@@ -1,4 +1,5 @@",
  " keep1",
  "-gone",
  "+new2",
  "+new3",
  " keep4",
  "\\ No newline at end of file",
  "@@ -20,2 +21,2 @@ function x() {",
  "-old",
  "+new21",
  " ctx22",
].join("\n");

test("right side lines are the added and context lines of each hunk", () => {
  assert.deepEqual([...rightSideLines(PATCH)], [1, 2, 3, 4, 21, 22]);
  assert.equal(rightSideLines(undefined).size, 0);
});

test("findings outside the diff and on a file with no patch move to the body", () => {
  const split = splitFindings(
    [
      { findingId: "a", file: "src/a.ts", line: 2, comment: "A" },
      { findingId: "b", file: "src/a.ts", line: 10, comment: "B" },
      { findingId: "c", file: "logo.png", line: 1, comment: "C" },
      { findingId: "d", file: "other.ts", line: 1, comment: "D" },
    ],
    [{ filename: "src/a.ts", patch: PATCH }, { filename: "logo.png" }],
  );
  assert.deepEqual(
    split.inline.map((f) => f.findingId),
    ["a"],
  );
  assert.equal(split.inline[0].inDiff, true);
  assert.deepEqual(
    split.body.map((f) => [f.findingId, f.inDiff]),
    [
      ["b", false],
      ["c", false],
      ["d", false],
    ],
  );
});

test("the payload is a COMMENT review with the summary and one bullet per body finding", () => {
  const payload = buildReviewPayload(
    "sha1",
    {
      inline: [
        {
          findingId: "a",
          file: "src/a.ts",
          line: 2,
          comment: "A",
          inDiff: true,
        },
      ],
      body: [
        {
          findingId: "b",
          file: "src/a.ts",
          line: 10,
          comment: "B",
          inDiff: false,
        },
      ],
    },
    " Looks fine. ",
  );
  assert.deepEqual(payload, {
    commit_id: "sha1",
    event: "COMMENT",
    body: "Looks fine.\n\n- src/a.ts:10: B",
    comments: [{ path: "src/a.ts", line: 2, side: "RIGHT", body: "A" }],
  });
  assert.equal(buildReviewPayload("s", { inline: [], body: [] }).body, "");
});

test("the hunk of a finding holds its line with the numbers of the cut", () => {
  assert.deepEqual(findingHunk(PATCH, 22), {
    hunk: {
      oldStart: 20,
      newStart: 21,
      lines: ["-old", "+new21", " ctx22"],
    },
    truncated: false,
  });
  assert.deepEqual(findingHunk(PATCH, 3, 1), {
    hunk: { oldStart: 3, newStart: 2, lines: ["+new2", "+new3", " keep4"] },
    truncated: true,
  });
  assert.equal(findingHunk(PATCH, 10), null);
});

test("a line has a hunk exactly when it can post inline", () => {
  const inline = rightSideLines(PATCH);
  for (let line = 1; line <= 30; line += 1) {
    assert.equal(
      findingHunk(PATCH, line) !== null,
      inline.has(line),
      `${line}`,
    );
  }
});

test("a finding on a line, a file or a patch outside the diff has no hunk", () => {
  const files = [
    { filename: "src/a.ts", patch: PATCH },
    { filename: "logo.png" },
  ];
  assert.equal(findingCode({ file: "src/a.ts", line: 21 }, files).kind, "hunk");
  for (const finding of [
    { file: "src/a.ts", line: 10 },
    { file: "logo.png", line: 1 },
    { file: "src/b.ts", line: 1 },
  ]) {
    assert.deepEqual(findingCode(finding, files), { kind: "outside-diff" });
  }
});
