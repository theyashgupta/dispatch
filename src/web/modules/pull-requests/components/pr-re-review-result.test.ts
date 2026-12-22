import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrReReviewResult } from "./PrReReviewResult.js";
import type { ReviewRun } from "../../../../shared/pr-review.js";

function renderResult(changed = false) {
  const run: ReviewRun = {
    id: "r",
    kind: "re-review",
    headSha: "abc12345",
    playbook: "",
    model: "model",
    effort: "high",
    capUsd: 3,
    status: "done",
    startedAt: "",
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: "",
    findings: [],
    dismissed: [],
    edits: {},
    threads: [
      {
        id: "t",
        origin: "dispatch",
        author: "ana",
        path: "a.ts",
        line: 1,
        outdated: false,
        firstComment: "Check",
        firstCommentId: 1,
        diffBase: "base",
        lastCommentAt: "",
      },
    ],
    verdicts: [
      {
        threadId: "t",
        verdict: "not-handled",
        reason: "Missing",
        proven: false,
        reply: "x".repeat(2000),
      },
    ],
    verdictEdits: changed ? { t: "partly" } : {},
    skippedResolved: 1,
  };
  const noop = () => undefined;
  return renderToStaticMarkup(
    createElement(PrReReviewResult, {
      agentLabel: "Helper",
      run,
      repository: "o/r",
      costLine: "",
      context: null,
      chat: null,
      children: null,
      drafts: {},
      posted: new Set<string>(),
      summary: { selected: false, text: "" },
      notice: null,
      progress: null,
      locked: false,
      busy: false,
      moved: false,
      postLabel: null,
      onReply: noop,
      onSummary: noop,
      onVerdict: noop,
      onFull: noop,
      onReReview: noop,
      onPost: noop,
    }),
  );
}
test("long replies grow until they reach the composer height limit and scroll", () => {
  const field = renderResult().match(/<textarea[^>]*>/)?.[0] ?? "";
  assert.match(field, /field-sizing-content/);
  assert.match(field, /max-h-52/);
  assert.match(field, /overflow-y-auto/);
});
test("the result shows the shared summary and a compact verdict with its accessible source", () => {
  const html = renderResult();
  assert.match(html, /1 thread: 1 not handled\. 1 resolved thread skipped\./);
  assert.match(
    html,
    /aria-label="Verdict of the review agent for a\.ts:1: Not handled"/,
  );
  assert.doesNotMatch(html, /Helper · Not handled/);
  const edited = renderResult(true);
  assert.match(edited, /aria-label="Your verdict for a\.ts:1: Partly handled"/);
  assert.match(edited, /text-muted-foreground[^>]*>changed</);
});
