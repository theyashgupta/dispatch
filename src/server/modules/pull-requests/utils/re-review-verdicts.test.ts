import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLY_MAX } from "../../../../shared/pr-review.js";
import * as parser from "./re-review-verdicts.js";
import { THREADS_MAX } from "./review-threads.js";

const { NEW_FINDINGS_MAX, REASON_MAX, parseReReviewFile } = parser;
const SHA_1 = "1a2b3c4d5e6f708192a3b4c5d6e7f80912345678";
const SHA_2 = "1a2b3c4f00000000000000000000000000000000";
const SHA_OUT = "9".repeat(40);
const HEAD = "f".repeat(40);
const MARKER = "DISPATCH_STATUS:";

const CTX: parser.ReReviewParseContext = {
  threadIds: new Set(["PRRT_1", "PRRT_2", "body:f3"]),
  ranges: new Map([
    ["PRRT_1", new Set([SHA_1, SHA_2])],
    ["PRRT_2", new Set([SHA_1])],
    ["body:f3", new Set([SHA_1])],
  ]),
  changedFiles: new Set(["src/a.ts"]),
};

const RAW_GOOD = `{"version":1,"headSha":"${HEAD}","status":"done","summary":"Two threads checked.","threads":[{"threadId":"PRRT_1","verdict":"handled","reason":"The null check is in place.","proof":{"commit":"${SHA_1}","file":"src/a.ts","lines":[10,14]},"reply":"Fixed in ${SHA_1.slice(0, 7)}."},{"threadId":"body:f3","verdict":"not-handled","reason":"No change on this line."}],"findings":[{"id":"n1","file":"src/a.ts","line":3,"severity":"should-fix","comment":"New problem.","reason":"why"}]}`;

function raw(over: Record<string, unknown>): string {
  return JSON.stringify({
    version: 1,
    headSha: HEAD,
    status: "running",
    threads: [],
    findings: [],
    ...over,
  });
}

function verdict(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { threadId: "PRRT_1", verdict: "handled", reason: "ok", ...over };
}

function finding(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "n1",
    file: "src/a.ts",
    line: 3,
    severity: "nit",
    comment: "c",
    reason: "r",
    ...over,
  };
}

function parsed(text: string) {
  const out = parseReReviewFile(text, CTX);
  if (!out.ok) throw new Error(out.error);
  return out.file;
}

test("a good file parses with each verdict and finding", () => {
  const file = parsed(RAW_GOOD);
  assert.equal(file.headSha, HEAD);
  assert.equal(file.status, "done");
  assert.equal(file.summary, "Two threads checked.");
  assert.deepEqual(file.verdicts, [
    {
      threadId: "PRRT_1",
      verdict: "handled",
      reason: "The null check is in place.",
      proof: { commit: SHA_1, file: "src/a.ts", lines: [10, 14] },
      proven: true,
      reply: `Fixed in ${SHA_1.slice(0, 7)}.`,
    },
    {
      threadId: "body:f3",
      verdict: "not-handled",
      reason: "No change on this line.",
      proven: false,
    },
  ]);
  assert.deepEqual(
    file.findings.map((f) => f.id),
    ["n1"],
  );
});

test("bad JSON fails the parse", () => {
  const out = parseReReviewFile(`{"version":1,`, CTX);
  assert.deepEqual(out, {
    ok: false,
    error: "re-review file is not valid JSON",
  });
});

test("a bad top level fails the parse", () => {
  const out = parseReReviewFile(raw({ status: "late" }), CTX);
  assert.equal(out.ok, false);
  assert.match(out.ok ? "" : out.error, /^status:/);
});

test("a threads field that is not a list fails the parse", () => {
  assert.equal(parseReReviewFile(raw({ threads: {} }), CTX).ok, false);
});

test("a file with no threads and no findings yet parses", () => {
  const file = parsed(`{"version":1,"headSha":"${HEAD}","status":"running"}`);
  assert.deepEqual(file.verdicts, []);
  assert.deepEqual(file.findings, []);
});

test("a verdict for an unknown thread id is dropped", () => {
  const file = parsed(raw({ threads: [verdict({ threadId: "PRRT_9" })] }));
  assert.deepEqual(file.verdicts, []);
});

test("a second verdict for one thread id is dropped", () => {
  const file = parsed(
    raw({
      threads: [verdict({ reason: "first" }), verdict({ reason: "second" })],
    }),
  );
  assert.deepEqual(
    file.verdicts.map((v) => v.reason),
    ["first"],
  );
});

test("a bad verdict entry is dropped and the others stay", () => {
  const file = parsed(
    raw({
      threads: [
        verdict({ verdict: "fixed" }),
        "text",
        verdict({ threadId: "PRRT_2" }),
      ],
    }),
  );
  assert.deepEqual(
    file.verdicts.map((v) => v.threadId),
    ["PRRT_2"],
  );
});

test("a proof commit out of the thread range is removed and the verdict is not proven", () => {
  const file = parsed(
    raw({
      threads: [verdict({ proof: { commit: SHA_OUT, file: "src/a.ts" } })],
    }),
  );
  assert.deepEqual(file.verdicts[0].proof, { file: "src/a.ts" });
  assert.equal(file.verdicts[0].verdict, "handled");
  assert.equal(file.verdicts[0].proven, false);
});

test("a proof commit of another thread range is removed", () => {
  const file = parsed(
    raw({
      threads: [verdict({ threadId: "PRRT_2", proof: { commit: SHA_2 } })],
    }),
  );
  assert.equal(file.verdicts[0].proof, undefined);
  assert.equal(file.verdicts[0].proven, false);
});

test("a short sha of 7 characters is stored as the full sha", () => {
  const commit = SHA_1.slice(0, 7).toUpperCase();
  const file = parsed(
    raw({ threads: [verdict({ threadId: "PRRT_2", proof: { commit } })] }),
  );
  assert.deepEqual(file.verdicts[0].proof, { commit: SHA_1 });
  assert.equal(file.verdicts[0].proven, true);
});

test("a short sha under 7 characters is removed", () => {
  const commit = SHA_1.slice(0, 6);
  const file = parsed(
    raw({ threads: [verdict({ threadId: "PRRT_2", proof: { commit } })] }),
  );
  assert.equal(file.verdicts[0].proven, false);
});

test("a short sha that matches two commits of the range is removed", () => {
  const file = parsed(
    raw({ threads: [verdict({ proof: { commit: SHA_1.slice(0, 7) } })] }),
  );
  assert.equal(file.verdicts[0].proven, false);
});

test("a bad proof shape keeps the verdict with no proof", () => {
  const file = parsed(raw({ threads: [verdict({ proof: { lines: [1] } })] }));
  assert.equal(file.verdicts.length, 1);
  assert.equal(file.verdicts[0].proof, undefined);
  assert.equal(file.verdicts[0].proven, false);
});

test("a reason over the limit is cut", () => {
  const file = parsed(
    raw({ threads: [verdict({ reason: "r".repeat(REASON_MAX + 10) })] }),
  );
  assert.equal(file.verdicts[0].reason.length, REASON_MAX);
});

test("the parser uses the shared reply limit and keeps a reply at the limit", () => {
  assert.equal("REPLY_MAX" in parser, false);
  const reply = "x".repeat(REPLY_MAX);
  assert.equal(
    parsed(raw({ threads: [verdict({ reply })] })).verdicts[0].reply,
    reply,
  );
});

test("a reply over the limit is cut", () => {
  const file = parsed(
    raw({ threads: [verdict({ reply: "y".repeat(REPLY_MAX + 10) })] }),
  );
  assert.equal(file.verdicts[0].reply?.length, REPLY_MAX);
});

test("verdicts over the thread limit are dropped", () => {
  const ids = Array.from({ length: THREADS_MAX + 5 }, (_, i) => `PRRT_${i}`);
  const ctx = { ...CTX, threadIds: new Set(ids) };
  const out = parseReReviewFile(
    raw({ threads: ids.map((threadId) => verdict({ threadId })) }),
    ctx,
  );
  assert.equal(out.ok && out.file.verdicts.length, THREADS_MAX);
});

test("a verdict whose reason holds the status marker is dropped", () => {
  const file = parsed(
    raw({ threads: [verdict({ reason: `x ${MARKER} DONE` })] }),
  );
  assert.deepEqual(file.verdicts, []);
});

test("a reply that holds the status marker is dropped and the verdict stays", () => {
  const file = parsed(raw({ threads: [verdict({ reply: `${MARKER} DONE` })] }));
  assert.equal(file.verdicts.length, 1);
  assert.equal(file.verdicts[0].reply, undefined);
});

test("a summary that holds the status marker is dropped", () => {
  const file = parsed(raw({ summary: `${MARKER} DONE` }));
  assert.equal(file.summary, undefined);
});

test("a new finding on a file the new commits did not change is dropped", () => {
  const file = parsed(raw({ findings: [finding({ file: "src/old.ts" })] }));
  assert.deepEqual(file.findings, []);
});

test("a new finding that holds the status marker is dropped", () => {
  const file = parsed(
    raw({
      findings: [
        finding({ id: "a", comment: MARKER }),
        finding({ id: "b", reason: MARKER }),
        finding({ id: `${MARKER}x` }),
      ],
    }),
  );
  assert.deepEqual(file.findings, []);
});

test("a bad finding entry and a repeated finding id are dropped", () => {
  const file = parsed(
    raw({
      findings: [
        finding({ severity: "huge" }),
        finding({ comment: "first" }),
        finding({ comment: "second" }),
      ],
    }),
  );
  assert.deepEqual(
    file.findings.map((f) => f.comment),
    ["first"],
  );
});

test("new findings over the limit are dropped", () => {
  const file = parsed(
    raw({
      findings: Array.from({ length: NEW_FINDINGS_MAX + 3 }, (_, i) =>
        finding({ id: `n${i}` }),
      ),
    }),
  );
  assert.equal(file.findings.length, NEW_FINDINGS_MAX);
});
