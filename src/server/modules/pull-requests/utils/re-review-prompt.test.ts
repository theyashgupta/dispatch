import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildReReviewPrompt,
  type ReReviewPromptContext,
} from "./re-review-prompt.js";

const HEAD = "f".repeat(40);
const BASE = "a".repeat(40);
const USER_TEXT = "Please guard the null case in parseUser.";
const FENCE_TEXT = "Try this:\n````ts\nif (!user) return;\n````";
const LONG_DASH = String.fromCharCode(0x2014);

const CTX: ReReviewPromptContext = {
  repo: "acme/app",
  number: 42,
  headSha: HEAD,
  newBase: BASE,
  contextPath: "/runs/r1/re-review.json",
  outputPath: "/runs/r1/findings.json",
  threadCount: 2,
  changedFiles: ["src/a.ts"],
  threads: [
    {
      id: "PRRT_1",
      origin: "other",
      author: "carol",
      path: "src/a.ts",
      line: 10,
      outdated: false,
      diffBase: BASE,
      comments: `carol: ${USER_TEXT}`,
      previousVerdict: "partly",
    },
    {
      id: "PRRT_2",
      origin: "bot",
      author: "coderabbitai[bot]",
      path: "src/a.ts",
      line: null,
      outdated: true,
      diffBase: BASE,
      warning: "The reviewed commit is gone after a force push.",
      comments: FENCE_TEXT,
    },
  ],
  diffs: { PRRT_1: "@@ -9,2 +9,3 @@\n+  if (!user) return;" },
  newDiff: "@@ -1,1 +1,2 @@\n+export const x = 1;",
};

const FORMAT_LINE = `{"version":1,"headSha":"${HEAD}","status":"running","summary":"...","threads":[{"threadId":"...","verdict":"handled","reason":"...","proof":{"commit":"<sha>","file":"src/a.ts","lines":[10,14]},"reply":"..."}],"findings":[{"id":"f1","file":"src/a.ts","line":12,"severity":"blocker","comment":"text for the author","reason":"why it is a problem","state":"open"}]}`;

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

for (const inline of [false, true]) {
  test(`the prompt holds the exact format line (inline ${inline})`, () => {
    const prompt = buildReReviewPrompt(CTX, { inline });
    assert.ok(prompt.split("\n").includes(FORMAT_LINE));
  });

  test(`the prompt has the safety rules (inline ${inline})`, () => {
    const prompt = buildReReviewPrompt(CTX, { inline });
    assert.ok(prompt.includes("Never post to GitHub."));
    assert.ok(prompt.includes("Never resolve a thread."));
    assert.ok(
      prompt.includes(
        "Never run git checkout, git switch, git stash or git reset.",
      ),
    );
    assert.ok(prompt.includes("Work only in this worktree."));
    assert.ok(prompt.includes("Report 20 new problems or fewer."));
  });

  test(`the prompt has no double hyphen, no long dash and no status marker (inline ${inline})`, () => {
    const prompt = buildReReviewPrompt(CTX, { inline });
    assert.equal(prompt.includes("-".repeat(2)), false);
    assert.equal(prompt.includes(LONG_DASH), false);
    assert.equal(prompt.includes("DISPATCH_STATUS:"), false);
  });
}

test("the inline prompt holds the comment text of other people once", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: true });
  assert.equal(count(prompt, USER_TEXT), 1);
  assert.equal(count(prompt, "if (!user) return;\\n````"), 1);
});

test("the inline prompt puts the threads, diffs and changed files in one fence", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: true });
  const mark = "`".repeat(5);
  const open = prompt.indexOf(`${mark}json\n`);
  assert.ok(open > 0, "the fence is longer than the backtick run in a comment");
  const body = prompt.slice(open + `${mark}json\n`.length);
  assert.ok(body.endsWith(`\n${mark}`));
  const data = JSON.parse(body.slice(0, -(mark.length + 1))) as {
    threads: { id: string; diff: string; previousVerdict?: string }[];
    changedFiles: string[];
    newDiff: string;
  };
  assert.deepEqual(
    data.threads.map((t) => [t.id, t.diff]),
    [
      ["PRRT_1", "@@ -9,2 +9,3 @@\n+  if (!user) return;"],
      ["PRRT_2", ""],
    ],
  );
  assert.equal(data.threads[0].previousVerdict, "partly");
  assert.deepEqual(data.changedFiles, ["src/a.ts"]);
  assert.equal(data.newDiff, "@@ -1,1 +1,2 @@\n+export const x = 1;");
});

test("the inline prompt asks for JSON only and names no file", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: true });
  assert.ok(
    prompt.includes(
      "Output only one JSON object in this format. Write no other text:",
    ),
  );
  assert.equal(prompt.includes(CTX.outputPath), false);
  assert.equal(prompt.includes("git diff"), false);
});

test("the file prompt names the context file and holds no comment text", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: false });
  assert.ok(prompt.includes(`Context file: ${CTX.contextPath}`));
  assert.ok(prompt.includes(`Output file: ${CTX.outputPath}`));
  assert.equal(count(prompt, USER_TEXT), 0);
  assert.equal(prompt.includes("`".repeat(3)), false);
});

test("the file prompt tells the session to run git and to save each 10 threads", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: false });
  assert.ok(
    prompt.includes(
      "Run `git log <diffBase>..HEAD` and `git diff <diffBase>..HEAD <path>` in this worktree.",
    ),
  );
  assert.ok(
    prompt.includes(`Run \`git diff ${BASE}..HEAD\` in this worktree.`),
  );
  assert.ok(prompt.includes("Rewrite the output file after each 10 threads."));
  assert.ok(
    prompt.includes('Set status to "done" in the output file when you finish.'),
  );
});

test("the prompt names the head, the base and the thread count", () => {
  const prompt = buildReReviewPrompt(CTX, { inline: false });
  assert.ok(prompt.includes("Repository: acme/app"));
  assert.ok(prompt.includes("Pull request: #42"));
  assert.ok(prompt.includes(`Head commit: ${HEAD}`));
  assert.ok(prompt.includes(`Base for new problems: ${BASE}`));
  assert.ok(prompt.includes("Threads to check: 2"));
});
