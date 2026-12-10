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
const { ownedTranscriptPage } = await import("./session-transcript.js");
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
const NEW_SID = "33333333-3333-4333-8333-333333333333";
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
const QUESTION = {
  type: "ask",
  tool: "AskUserQuestion",
  input: {
    questions: [
      {
        question: "Review the tests too?",
        header: "Scope",
        options: [{ label: "Yes" }, { label: "No" }],
        multiSelect: false,
      },
    ],
  },
};
const SCENARIOS = [
  {
    turns: [
      [
        { type: "text", text: "reviewing" },
        { type: "result", subtype: "error_max_budget_usd", cost: 2.9 },
      ],
    ],
  },
  { startCost: 2.9, turns: [[{ type: "result", cost: 0.5 }]] },
  { startCost: 3.4, turns: [[{ type: "result", cost: 0.25 }]] },
  { startCost: 3.65, turns: [[{ type: "result", cost: 0.25 }]] },
  { turns: [[{ type: "result", cost: 3.5 }]] },
  {
    turns: [
      [
        { type: "ask", tool: "Bash", input: { command: "ls" } },
        { type: "result", cost: 3.5 },
      ],
      [{ type: "wait" }],
    ],
  },
  {
    turns: [
      [
        { type: "text", text: "reviewing" },
        { type: "crash", code: 1 },
      ],
    ],
  },
  { turns: [[QUESTION, { type: "wait" }]] },
  { turns: [[QUESTION]] },
  { sessionId: NEW_SID, turns: [[QUESTION]] },
  { turns: [[QUESTION]] },
];
const launches: { resumeId?: string; budgetUsd: number }[] = [];

Object.assign(svc.prReviewTools, {
  prState: () =>
    Promise.resolve({
      state: "open",
      headSha: SHA,
      author: "mchen",
      base: "main",
    }),
  fetchBase: () => Promise.resolve(),
  revParseVerify: () => Promise.resolve(true),
  mergeBase: () => Promise.resolve(SHA),
  prFiles: () => Promise.resolve([]),
  reviewComments: () => Promise.resolve([]),
  login: () => Promise.resolve("yash"),
  findClones: () =>
    Promise.resolve([
      {
        path: "/repo",
        boardKey: DEFAULT_BOARD_KEY,
        workspaceRoot: path.join(env.root, "ws"),
      },
    ]),
  waitForMemory: () => Promise.resolve({ ok: true }),
  assertSandboxAvailable: () => {},
  prepareWorktree: () => Promise.resolve(SHA),
  updateWorktree: () => Promise.resolve(SHA),
  launch: (input: { resumeId?: string; budgetUsd: number }) => {
    const scenario = path.join(cwd, `scenario-${launches.length}.json`);
    fs.writeFileSync(
      scenario,
      JSON.stringify({
        sessionId: CLAUDE_SID,
        ...SCENARIOS[launches.length],
      }),
    );
    launches.push({ resumeId: input.resumeId, budgetUsd: input.budgetUsd });
    return Promise.resolve({
      argv: fakeStreamArgv(script),
      env: {
        ...process.env,
        FAKE_CLAUDE_STREAM_SCENARIO: scenario,
        FAKE_CLAUDE_STREAM_LOG: `${scenario}.log`,
      },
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

/** Write the findings file of a run with the given status. */
function writeFindings(file: string, status: "running" | "done"): void {
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      headSha: SHA,
      status,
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
}

test("the CLI budget stops the review inside a turn, the run is capped, and a raise resumes the same conversation", async () => {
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
    "capped by the budget",
  );
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(KEY)),
    5000,
    "child stopped",
  );
  const session = await svc.getReview(ID);
  assert.equal(session.state, "live");
  assert.equal(session.claudeSessionId, CLAUDE_SID);
  assert.equal(session.cost, 2.9);
  assert.equal((await lastRun()).costUsd, 2.9);
  assert.deepEqual(launches, [{ resumeId: undefined, budgetUsd: 3 }]);

  await assert.rejects(stream.sendStream(ID, KEY, "one more question"), {
    code: "cap-reached",
  });
  assert.equal(launches.length, 1);

  await svc.setCap(ID, 6);
  await waitFor(
    async () => (await lastRun()).status === "waiting",
    5000,
    "continued turn ended",
  );
  const run = await lastRun();
  assert.equal(run.costUsd, 3.4);
  assert.equal(launches[1]?.resumeId, CLAUDE_SID);
  assert.ok(Math.abs((launches[1]?.budgetUsd ?? 0) - 3.1) < 1e-9);
});

test("a waiting run finishes when its findings file says done, and Run again resumes with the full cap", async () => {
  const waiting = await lastRun();
  writeFindings(waiting.findingsPath, "done");
  await waitFor(
    async () => (await lastRun()).status === "done",
    3000,
    "waiting run done",
  );
  assert.equal(svc.prReviewTools.streamAlive(KEY), true);

  await svc.runAgain(ID);
  await waitFor(
    async () => (await lastRun()).status === "waiting",
    5000,
    "second run turn ended",
  );
  const run = await lastRun();
  assert.notEqual(run.id, waiting.id);
  assert.equal(run.costUsd, 0.25);
  assert.deepEqual(launches[2], { resumeId: CLAUDE_SID, budgetUsd: 6 });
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
  const page = await ownedTranscriptPage(KEY, { limit: 50 });
  assert.equal(page.found, true);
  assert.ok(page.events.length > 0);
  assert.equal(
    (await ownedTranscriptPage("review:acme__api__99", { limit: 5 })).found,
    false,
  );
});

test("a review key that names a folder outside the reviews root finds no transcript", async () => {
  const outside = path.join(env.root, "outside");
  const dir = path.join(outside, "projects", "-w");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(FIXTURE, path.join(dir, `${CLAUDE_SID}.jsonl`));
  for (const key of [
    `review:${outside}`,
    `review:../../outside`,
    `review:${ID}/../../outside`,
  ]) {
    const page = await ownedTranscriptPage(key, { limit: 5 });
    assert.equal(page.found, false, key);
  }
});

test("a send after the child is gone resumes the stored conversation, and stop ends it", async () => {
  await stream.stopStream(KEY);
  assert.equal(svc.prReviewTools.streamAlive(KEY), false);
  const run = await lastRun();
  writeFindings(run.findingsPath, "running");
  await waitFor(
    async () => (await lastRun()).findings.length === 1,
    3000,
    "findings",
  );
  await svc.recheckFinding(ID, run.id, "f1");
  assert.equal(launches[3]?.resumeId, CLAUDE_SID);
  assert.equal(svc.prReviewTools.streamAlive(KEY), true);
  await svc.stopReview(ID, "user");
  assert.equal(svc.prReviewTools.streamAlive(KEY), false);
  await assert.rejects(stream.sendStream(ID, KEY, "hello"), {
    code: "unknown-session",
  });
});

test("the turn-end check caps a run whose turn ended over the cap without a budget stop", async () => {
  const id = "acme__api__13";
  await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 13,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  const run = async () => (await svc.getReview(id)).runs.at(-1)!;
  await waitFor(
    async () => (await run()).status === "capped",
    5000,
    "capped at turn end",
  );
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(`review:${id}`)),
    5000,
    "child stopped",
  );
  assert.equal((await run()).costUsd, 3.5);
  assert.deepEqual(launches[4], { resumeId: undefined, budgetUsd: 3 });
});

test("the turn-end cap check keeps the queued message that the clean turn end wrote, with a notice", async () => {
  const id = "acme__api__14";
  const key = `review:${id}`;
  await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 14,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  await waitFor(
    async () =>
      (await svc.getReview(id)).state === "live" &&
      stream.streamStatus(id, key).requests.length === 1,
    5000,
    "live with an open request",
  );
  assert.equal(
    await stream.sendStream(id, key, "check the tests too"),
    "queued",
  );
  const [request] = stream.streamStatus(id, key).requests;
  await stream.answerStream(id, key, request.id, { choice: "allow_once" });
  await waitFor(
    async () => (await svc.getReview(id)).runs.at(-1)!.status === "capped",
    5000,
    "capped at turn end",
  );
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(key)),
    5000,
    "child stopped",
  );
  const status = stream.streamStatus(id, key);
  assert.equal(status.unsent, "check the tests too");
  assert.match(
    status.notice ?? "",
    /1 queued message was not sent: the spend cap was reached\./,
  );
});

test("a child that crashes in a turn fails the run with an error instead of leaving it waiting", async () => {
  const id = "acme__api__17";
  await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 17,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  const run = async () => (await svc.getReview(id)).runs.at(-1)!;
  await waitFor(
    async () => !["starting", "running"].includes((await run()).status),
    5000,
    "run settled after the crash",
  );
  await new Promise((r) => setTimeout(r, 200));
  const settled = await run();
  assert.equal(settled.status, "failed");
  assert.match(settled.error ?? "", /Run the review again/);
  assert.equal(svc.prReviewTools.streamAlive(`review:${id}`), false);
});

test("a question from Claude makes the run waiting, the answer makes it running, and a stop drops the question", async () => {
  const start = (number: number) =>
    svc.startReview({
      owner: "acme",
      repo: "api",
      number,
      playbook: "Colleague review",
      model: "claude-opus-5-5",
      effort: "high",
      capUsd: 3,
    });
  const runOf = async (id: string) => (await svc.getReview(id)).runs.at(-1)!;

  const answered = "acme__api__18";
  await start(18);
  await waitFor(
    async () => (await runOf(answered)).status === "waiting",
    5000,
    "waiting on the question",
  );
  const [request] = stream.streamStatus(
    answered,
    `review:${answered}`,
  ).requests;
  assert.equal(request?.kind, "question");
  await stream.answerStream(answered, `review:${answered}`, request.id, {
    choice: "answer",
    answers: { "Review the tests too?": "Yes" },
  });
  await waitFor(
    async () => (await runOf(answered)).status === "running",
    5000,
    "running after the answer",
  );
  await svc.stopReview(answered, "user");

  const stopped = "acme__api__19";
  await start(19);
  await waitFor(
    async () => (await runOf(stopped)).status === "waiting",
    5000,
    "waiting on the question",
  );
  await svc.stopReview(stopped, "user");
  assert.equal((await runOf(stopped)).status, "stopped");
  assert.deepEqual(
    stream.streamStatus(stopped, `review:${stopped}`).requests,
    [],
  );
});

test("BT-273-03: a new review conversation never shows an older conversation file of the same folder", async () => {
  const id = "acme__api__20";
  const key = `review:${id}`;
  const started = await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 20,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  const dir = path.join(
    insideReviews(id, "claude-config"),
    "projects",
    started.worktreePath.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(FIXTURE, path.join(dir, `${CLAUDE_SID}.jsonl`));
  assert.equal(
    (await ownedTranscriptPage(key, { limit: 50 })).events.length,
    0,
  );

  await waitFor(
    async () =>
      (await svc.getReview(id)).claudeSessionId === NEW_SID &&
      stream.streamStatus(id, key).requests.length === 1,
    5000,
    "live with the new conversation id",
  );
  assert.equal(
    (await ownedTranscriptPage(key, { limit: 50 })).events.length,
    0,
  );

  fs.copyFileSync(FIXTURE, path.join(dir, `${NEW_SID}.jsonl`));
  assert.ok((await ownedTranscriptPage(key, { limit: 50 })).events.length > 0);
  await svc.stopReview(id, "user");
});

test("BT-273-05: a child that dies while a question is open fails the waiting run", async () => {
  const id = "acme__api__21";
  const log = path.join(cwd, `scenario-${launches.length}.json.log`);
  await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 21,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  const run = async () => (await svc.getReview(id)).runs.at(-1)!;
  await waitFor(
    async () =>
      (await run()).status === "waiting" &&
      stream.streamStatus(id, `review:${id}`).requests.length === 1,
    5000,
    "waiting on the question",
  );
  const { pid } = JSON.parse(fs.readFileSync(log, "utf8").split("\n")[0]) as {
    pid: number;
  };
  process.kill(pid, "SIGKILL");
  await waitFor(
    async () => (await run()).status === "failed",
    5000,
    "run failed after the exit",
  );
  assert.match((await run()).error ?? "", /Run the review again/);
});
