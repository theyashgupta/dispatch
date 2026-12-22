import assert from "node:assert/strict";
import { test } from "node:test";
import { lastFullRun, type ReviewRun } from "./pr-review.js";

test("lastFullRun skips re-reviews and recognizes legacy full runs", () => {
  const legacy: ReviewRun = {
    id: "1",
    headSha: "a",
    playbook: "P",
    model: "m",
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
  };
  const full: ReviewRun = { ...legacy, id: "2", kind: "review" };
  const check: ReviewRun = { ...legacy, id: "3", kind: "re-review" };
  assert.equal(lastFullRun({ runs: [legacy, full, check] }), full);
  assert.equal(lastFullRun({ runs: [legacy, check] }), legacy);
  assert.equal(lastFullRun({ runs: [check] }), undefined);
});
