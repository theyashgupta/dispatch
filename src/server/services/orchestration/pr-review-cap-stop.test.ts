import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { installReviewProcessGuard } from "../../test-support/review-process-guard.js";

const env = isolateEnv();
installReviewProcessGuard(env, async () => {
  await stream.stopAllStreams();
  env.cleanup();
});
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const svc = await import("./pr-review-session.js");
const stream = await import("./stream-session.js");
const { doneStopTools } = await import("./done-stop.js");
const { insideReviews } = await import("../../store/review.store.js");
const accounts = await import("./claude-accounts.js");

const ACCOUNT_B = "44444444-4444-4444-8444-444444444444";
await accounts.upsertAccount({
  id: ACCOUNT_B,
  email: "b@example.com",
  orgId: "org",
  orgName: "Org",
  subscriptionType: "max",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});
fs.mkdirSync(accounts.accountDir(ACCOUNT_B), { recursive: true });

const script = writeFakeClaudeStream(env.binDir);

const SHA = "a".repeat(40);
const CLAUDE_SID = "22222222-2222-4222-8222-222222222222";
const playbooks = path.join(env.dispatchDir, "playbooks");
fs.mkdirSync(playbooks, { recursive: true });
fs.writeFileSync(
  path.join(playbooks, "colleague.md"),
  "---\nname: Colleague review\nreview: both\n---\nReview it.\n\n{extra}",
);
const cwd = fs.mkdtempSync(path.join(env.root, "child-"));

const MESSAGE_USD_030 = {
  type: "message",
  usage: { input_tokens: 10_000, output_tokens: 4000 },
};
const MESSAGE_USD_080 = {
  type: "message",
  usage: { input_tokens: 20_000, output_tokens: 12_000 },
};

const SCENARIOS: Record<number, object[]> = {
  21: [
    {
      turns: [
        [
          MESSAGE_USD_030,
          MESSAGE_USD_080,
          { type: "wait", ms: 3000, interruptCost: 0.4 },
          MESSAGE_USD_030,
          { type: "result", cost: 0.4 },
        ],
      ],
    },
    { startCost: 0.4, turns: [[{ type: "result", cost: 0.1 }]] },
  ],
  22: [
    {
      turns: [
        [
          MESSAGE_USD_030,
          { type: "wait", ms: 800 },
          { type: "result", cost: 0.25 },
        ],
      ],
    },
  ],
  23: [
    {
      turns: [
        [
          MESSAGE_USD_030,
          { type: "wait", ms: 400 },
          { type: "result", cost: 0.3 },
        ],
        [MESSAGE_USD_030, { type: "result", cost: 0.3 }],
      ],
    },
  ],
  24: [
    {
      turns: [
        [
          { type: "ask", tool: "Bash", input: { command: "ls" }, noWait: true },
          MESSAGE_USD_030,
          MESSAGE_USD_080,
          { type: "wait", ms: 3000, interruptCost: 0.2 },
        ],
      ],
    },
  ],
  25: [
    {
      turns: [
        [MESSAGE_USD_030, MESSAGE_USD_080, { type: "wait", silent: true }],
      ],
    },
  ],
  26: [{ turns: [[MESSAGE_USD_030, { type: "wait" }]] }],
  28: [
    { turns: [[MESSAGE_USD_030, { type: "result", cost: 0.3 }]] },
    {
      startCost: 0.3,
      turns: [
        [MESSAGE_USD_080, { type: "wait", ms: 3000, interruptCost: 0.4 }],
      ],
    },
  ],
  27: [
    { turns: [[MESSAGE_USD_030, { type: "wait" }]] },
    {
      turns: [
        [
          MESSAGE_USD_080,
          { type: "wait", ms: 300 },
          { type: "result", cost: 0.1 },
        ],
      ],
    },
  ],
};
const launches: {
  reviewId: string;
  resumeId?: string;
  budgetUsd: number;
  accountId?: string;
}[] = [];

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
  launch: (input: {
    reviewId: string;
    resumeId?: string;
    budgetUsd: number;
    accountId: string;
  }) => {
    const number = Number(input.reviewId.split("__").at(-1));
    const nth = launches.filter((l) => l.reviewId === input.reviewId).length;
    const scenario = path.join(
      cwd,
      `scenario-${String(number)}-${String(nth)}.json`,
    );
    fs.writeFileSync(
      scenario,
      JSON.stringify({ sessionId: CLAUDE_SID, ...SCENARIOS[number]?.[nth] }),
    );
    launches.push(input);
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

const idOf = (number: number) => `acme__api__${String(number)}`;
const keyOf = (number: number) => `review:${idOf(number)}`;
const lastRun = async (number: number) =>
  (await svc.getReview(idOf(number))).runs.at(-1)!;
const turnCost = async (number: number) =>
  svc.withTurnCost(await svc.getReview(idOf(number))).turnCostUsd ?? 0;
const near = (actual: number, expected: number) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${String(actual)} is not ${String(expected)}`,
  );

function interrupted(number: number, nth = 0): boolean {
  const log = path.join(
    cwd,
    `scenario-${String(number)}-${String(nth)}.json.log`,
  );
  return fs
    .readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .some((line) =>
      String((JSON.parse(line) as { stdin?: string }).stdin).includes(
        '"subtype":"interrupt"',
      ),
    );
}

function start(number: number, capUsd: number) {
  return svc.startReview({
    owner: "acme",
    repo: "api",
    number,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd,
  });
}

void test("a turn that passes the cap at the end of a model message is interrupted, counted once and capped", async () => {
  await start(21, 1);
  await waitFor(
    async () => (await lastRun(21)).status === "capped",
    2500,
    "capped inside the turn",
  );
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(keyOf(21))),
    3000,
    "child stopped",
  );
  assert.equal(interrupted(21), true);
  const session = await svc.getReview(idOf(21));
  near(session.cost ?? 0, 0.4);
  near((await lastRun(21)).costUsd, 0.4);
  assert.equal(session.turnCostUsd, undefined);
  assert.equal(await turnCost(21), 0);
});

void test("Raise cap after a cap stop continues the same conversation from the counted cost", async () => {
  await svc.setCap(idOf(21), 3);
  await waitFor(
    async () => {
      const run = await lastRun(21);
      return run.status === "waiting" && run.costUsd > 0.4 + 1e-9;
    },
    5000,
    "continued turn counted",
  );
  const resumed = launches.filter((l) => l.reviewId === idOf(21))[1];
  assert.equal(resumed?.resumeId, CLAUDE_SID);
  near(resumed?.budgetUsd ?? 0, 2.6);
  near((await lastRun(21)).costUsd, 0.5);
});

void test("a turn that ends below the cap shows its running cost and is not stopped", async () => {
  await start(22, 1);
  await waitFor(
    async () => (await turnCost(22)) > 0,
    3000,
    "running cost shown",
  );
  near(await turnCost(22), 0.3);
  const stored = await svc.getReview(idOf(22));
  assert.equal(stored.turnCostUsd, undefined);
  assert.equal(stored.cost, undefined);
  await waitFor(
    async () =>
      (await svc.getReview(idOf(22))).cost === 0.25 &&
      (await lastRun(22)).costUsd > 0,
    3000,
    "turn counted",
  );
  near((await lastRun(22)).costUsd, 0.25);
  assert.equal(await turnCost(22), 0);
  assert.equal(interrupted(22), false);
});

void test("two fast turns are each counted once, from their results", async () => {
  await start(23, 1);
  await waitFor(
    () => Promise.resolve(svc.prReviewTools.streamBusy(keyOf(23))),
    3000,
    "first turn runs",
  );
  assert.equal(
    await stream.sendStream(idOf(23), keyOf(23), "check the tests too"),
    "queued",
  );
  await waitFor(
    async () =>
      (await lastRun(23)).status === "waiting" &&
      (await svc.getReview(idOf(23))).cost === 0.6,
    5000,
    "both turns counted",
  );
  await new Promise((r) => setTimeout(r, 200));
  near((await lastRun(23)).costUsd, 0.6);
  assert.equal(await turnCost(23), 0);
  assert.equal(interrupted(23), false);
});

void test("a cap stop while a permission request is open ends capped and stays capped", async () => {
  await start(24, 1);
  await waitFor(
    async () => (await lastRun(24)).status === "capped",
    2500,
    "capped inside the turn",
  );
  await new Promise((r) => setTimeout(r, 300));
  const run = await lastRun(24);
  assert.equal(run.status, "capped");
  near(run.costUsd, 0.2);
  assert.equal(interrupted(24), true);
});

void test("a Stop drops the running cost, so the next run of the review starts from zero", async () => {
  await start(27, 1);
  await waitFor(
    async () => (await turnCost(27)) > 0,
    3000,
    "running cost shown",
  );
  await svc.stopReview(idOf(27), "user");
  assert.equal(await turnCost(27), 0);
  await start(27, 1);
  await waitFor(
    async () => (await svc.getReview(idOf(27))).cost === 0.1,
    15_000,
    "second run counted",
  );
  const run = await lastRun(27);
  assert.notEqual(run.status, "capped");
  near(run.costUsd, 0.1);
  assert.equal(interrupted(27, 1), false);
});

void test("a cap stop with no result after the interrupt counts the running cost once and caps the run", async () => {
  svc.prReviewTools.capStopWaitMs = 300;
  await start(25, 1);
  await waitFor(
    async () => (await lastRun(25)).status === "capped",
    3000,
    "capped after the wait",
  );
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(keyOf(25))),
    3000,
    "child stopped",
  );
  const session = await svc.getReview(idOf(25));
  assert.equal(session.cost, undefined);
  assert.ok(session.costCountedAt !== undefined);
  near((await lastRun(25)).costUsd, 1.1);
  assert.equal(await turnCost(25), 0);
});

void test("a move keeps the run cap: the relaunch gets what is left, a usage frame past the cap still caps the run, and a capped run refuses a launch", async () => {
  await start(28, 1);
  await waitFor(
    async () =>
      (await svc.getReview(idOf(28))).cost === 0.3 &&
      !svc.prReviewTools.streamBusy(keyOf(28)),
    5000,
    "first turn counted",
  );
  assert.equal(await svc.moveReviewAccount(idOf(28), ACCOUNT_B), "moved");
  assert.equal(svc.prReviewTools.streamAlive(keyOf(28)), false);
  near((await lastRun(28)).capUsd, 1);
  await stream.sendStream(idOf(28), keyOf(28), "go on");
  const relaunch = launches.filter((l) => l.reviewId === idOf(28))[1];
  assert.equal(relaunch?.accountId, ACCOUNT_B);
  assert.equal(relaunch?.resumeId, CLAUDE_SID);
  near(relaunch?.budgetUsd ?? 0, 0.7);
  await waitFor(
    async () => (await lastRun(28)).status === "capped",
    5000,
    "capped after the move",
  );
  assert.equal(interrupted(28, 1), true);
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(keyOf(28))),
    3000,
    "child stopped",
  );
  await assert.rejects(stream.sendStream(idOf(28), keyOf(28), "more"), {
    code: "cap-reached",
  });
  assert.equal(launches.filter((l) => l.reviewId === idOf(28)).length, 2);
});

void test("a restart in the middle of a turn counts the turn once, from the transcript", async () => {
  await start(26, 5);
  await waitFor(
    async () => (await turnCost(26)) > 0,
    3000,
    "running cost shown",
  );
  const session = await svc.getReview(idOf(26));
  assert.equal(session.cost, undefined);
  await new Promise((r) => setTimeout(r, 20));
  const dir = path.join(
    insideReviews(idOf(26), "claude-config"),
    "projects",
    session.worktreePath.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  const at = (ms: number) => new Date(Date.now() - ms).toISOString();
  fs.writeFileSync(
    path.join(dir, `${CLAUDE_SID}.jsonl`),
    [
      { type: "user", timestamp: at(10), message: { content: "Review it." } },
      {
        type: "assistant",
        timestamp: at(5),
        message: {
          id: "msg_1",
          model: "fake-model",
          usage: { input_tokens: 10_000, output_tokens: 4000 },
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );
  await stream.stopStream(keyOf(26));
  await svc.resumeReviewsAtBoot();
  const run = await lastRun(26);
  near(run.costUsd, 0.3);
  assert.equal(run.status, "failed");
});
