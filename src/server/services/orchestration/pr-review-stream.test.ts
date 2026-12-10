import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const svc = await import("./pr-review-session.js");
const stream = await import("./stream-session.js");
const { transcriptPage } = await import("./session-transcript.js");
const { doneStopTools } = await import("./done-stop.js");
const { insideReviews } = await import("../../store/review.store.js");

const script = writeFakeClaudeStream(env.binDir);
after(async () => {
  await stream.stopAllStreams();
  env.cleanup();
});

const SHA = "a".repeat(40);
const ID = "acme__api__12";
const KEY = `review:${ID}`;
const CLAUDE_SID = "22222222-2222-4222-8222-222222222222";
const FIXTURE = path.resolve(
  import.meta.dirname,
  "../../test-support/fixtures/transcripts/full-session.jsonl",
);
const playbooks = path.join(env.dispatchDir, "playbooks");
fs.mkdirSync(playbooks, { recursive: true });
fs.writeFileSync(
  path.join(playbooks, "colleague.md"),
  "---\nname: Colleague review\nreview: both\n---\nReview it.\n\n{extra}",
);
const cwd = fs.mkdtempSync(path.join(env.root, "child-"));
const scenario = path.join(cwd, "scenario.json");
fs.writeFileSync(
  scenario,
  JSON.stringify({
    sessionId: CLAUDE_SID,
    turns: [
      [
        { type: "text", text: "reviewing" },
        { type: "result", cost: 4 },
      ],
      [{ type: "result", cost: 0.5 }],
      [{ type: "result", cost: 0.5 }],
    ],
  }),
);
const resumes: (string | undefined)[] = [];

Object.assign(svc.prReviewTools, {
  prState: () =>
    Promise.resolve({ state: "open", headSha: SHA, author: "mchen" }),
  prFiles: () => Promise.resolve([]),
  reviewComments: () => Promise.resolve([]),
  login: () => Promise.resolve("yash"),
  matchBoardRepo: () =>
    Promise.resolve({
      boardKey: DEFAULT_BOARD_KEY,
      repoPath: "/repo",
      repo: "acme/api",
      workspaceRoot: path.join(env.root, "ws"),
    }),
  waitForMemory: () => Promise.resolve({ ok: true }),
  assertSandboxAvailable: () => {},
  prepareWorktree: () => Promise.resolve(SHA),
  launch: (input: { resumeId?: string }) => {
    resumes.push(input.resumeId);
    return Promise.resolve({
      argv: fakeStreamArgv(script),
      env: { ...process.env, FAKE_CLAUDE_STREAM_SCENARIO: scenario },
      cwd,
    });
  },
});
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  terminate: () => Promise.resolve(),
});

const lastRun = async () => (await svc.getReview(ID)).runs.at(-1)!;

test("a review runs on the stream: the claude id is stored, the turn cost caps the run, and the cap continues it", async () => {
  await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 12,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  await waitFor(
    async () => (await lastRun()).status === "capped",
    5000,
    "capped at turn end",
  );
  const session = await svc.getReview(ID);
  assert.equal(session.state, "live");
  assert.equal(session.claudeSessionId, CLAUDE_SID);
  assert.equal(session.cost, 4);
  assert.equal((await lastRun()).costUsd, 4);
  assert.equal(svc.prReviewTools.streamAlive(KEY), true);

  await svc.setCap(ID, 6);
  await waitFor(
    async () => (await svc.getReview(ID)).cost === 4.5,
    5000,
    "continued turn",
  );
  const run = await lastRun();
  assert.equal(run.status, "running");
  assert.equal(run.costUsd, 4.5);
  assert.deepEqual(resumes, [undefined]);
});

test("the review transcript reads the file under the review's claude config only", async () => {
  const session = await svc.getReview(ID);
  const dir = path.join(
    insideReviews(ID, "claude-config"),
    "projects",
    session.worktreePath.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(FIXTURE, path.join(dir, `${CLAUDE_SID}.jsonl`));
  const page = await transcriptPage(KEY, { limit: 50 });
  assert.equal(page.found, true);
  assert.ok(page.events.length > 0);
  assert.equal(
    (await transcriptPage("review:acme__api__99", { limit: 5 })).found,
    false,
  );
});

test("a send after the child is gone resumes the stored conversation, and stop ends it", async () => {
  await stream.stopStream(KEY);
  assert.equal(svc.prReviewTools.streamAlive(KEY), false);
  const run = await lastRun();
  fs.writeFileSync(
    run.findingsPath,
    JSON.stringify({
      version: 1,
      headSha: SHA,
      status: "running",
      findings: [
        {
          id: "f1",
          file: "a.ts",
          line: 1,
          severity: "nit",
          comment: "c",
          reason: "r",
        },
      ],
    }),
  );
  await waitFor(
    async () => (await lastRun()).findings.length === 1,
    3000,
    "findings",
  );
  await svc.recheckFinding(ID, run.id, "f1");
  assert.deepEqual(resumes, [undefined, CLAUDE_SID]);
  assert.equal(svc.prReviewTools.streamAlive(KEY), true);
  await svc.stopReview(ID, "user");
  assert.equal(svc.prReviewTools.streamAlive(KEY), false);
  await assert.rejects(stream.sendStream(ID, KEY, "hello"), {
    code: "unknown-session",
  });
});
