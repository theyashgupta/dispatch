import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrReviewRunning } from "./PrReviewRunning.js";
import type { ReviewRun } from "../../../../shared/pr-review.js";

test("Run again is secondary for a capped run", () => {
  assert.match(
    renderStopped(undefined, "capped"),
    /data-variant="secondary"[^>]*>Run again<\/button>/,
  );
});

test("Run again is primary for a waiting run", () => {
  assert.match(
    renderStopped(undefined, "waiting"),
    /data-variant="primary"[^>]*>Run again<\/button>/,
  );
});

function renderStopped(
  agentLabel?: string,
  status: ReviewRun["status"] = "waiting",
) {
  const session = { agentLabel };
  const run: ReviewRun = {
    id: "r",
    headSha: "a1b2c3d4",
    playbook: "Review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
    status,
    error: "Exit",
    startedAt: "",
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: "",
    findings: [],
    dismissed: [],
    edits: {},
  };
  return renderToStaticMarkup(
    createElement(PrReviewRunning, {
      ...session,
      run,
      context: null,
      costLine: "",
      chat: null,
      live: true,
      locked: false,
      stopping: false,
      raiseCap: null,
      runningAgain: false,
      error: null,
      onCancel: () => undefined,
      onRunAgain: () => undefined,
      onSkip: () => undefined,
    }),
  );
}
test("The review message names Claude", () => {
  const html = renderStopped("Claude");
  assert.ok(html.includes("Claude stopped at a1b2c3d"));
  assert.ok(
    html.includes(
      "Claude stopped before the review finished. Run the review again to continue.",
    ),
  );
});

test("The review message uses the session label", () => {
  const html = renderStopped("Helper");
  assert.ok(html.includes("Helper stopped at a1b2c3d"));
  assert.ok(
    html.includes(
      "Helper stopped before the review finished. Run the review again to continue.",
    ),
  );
});

test("The review message uses Claude for a session with no label", () => {
  assert.ok(
    renderStopped().includes(
      "Claude stopped before the review finished. Run the review again to continue.",
    ),
  );
});
