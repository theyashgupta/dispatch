import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, test, type TestContext } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { installReviewProcessGuard } from "../../test-support/review-process-guard.js";

const env = isolateEnv();
const guard = installReviewProcessGuard(env, async () => {
  await stream.stopAllStreams();
  env.cleanup();
});
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const svc = await import("./pr-review-session.js");
const stream = await import("./stream-session.js");
const { ownedTranscriptPage } = await import("./session-transcript.js");
const { doneStopTools } = await import("./done-stop.js");
const { insideReviews, readReviewSession } =
  await import("../../store/review.store.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const accountEvents: { type: string; cardId?: string | null }[] = [];
setBoardRepository(
  fakeBoardRepository({
    recordAccountEvent: (type, _reason, cardId) => {
      accountEvents.push({ type, cardId });
      return Promise.resolve();
    },
  }),
);

const reviewIds = new Set<string>();

async function assertReviewAccounts() {
  for (const id of reviewIds) {
    const key = `review:${id}`;
    if (!stream.streamStatus(id, key).alive) continue;
    const stored = await readReviewSession(id);
    assert.ok(stored);
    if (
      stored.claudeAccountId !== undefined &&
      stream.streamStatus(id, key).alive
    )
      assert.equal(stored.claudeAccountId, stream.streamAccountId(key), id);
  }
}

afterEach(assertReviewAccounts);

async function stopCheckedReview(id: string) {
  try {
    await assertReviewAccounts();
  } finally {
    await svc.stopReview(id, "user");
  }
}

const script = writeFakeClaudeStream(env.binDir);

const SHA = "a".repeat(40);
const ID = "acme__api__12";
const KEY = `review:${ID}`;
const CLAUDE_SID = "22222222-2222-4222-8222-222222222222";
const NEW_SID = "33333333-3333-4333-8333-333333333333";
const CLEARED_SID = "77777777-7777-4777-8777-777777777777";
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
  launch: (input: {
    reviewId: string;
    resumeId?: string;
    budgetUsd: number;
  }) => {
    reviewIds.add(input.reviewId);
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

test("the CLI budget stops the review inside a turn, the run is capped, and a raise resumes the same conversation", async (t) => {
  const port = svc.reviewStreamPort;
  const budget = t.mock.method(port, "budgetEnded", {});
  const addCost = port.addCost.bind(port);
  let stopsBeforeCost: number | undefined;
  t.mock.method(
    port,
    "addCost",
    async (...args: Parameters<typeof addCost>) => {
      await new Promise((resolve) => setImmediate(resolve));
      await addCost(...args);
      stopsBeforeCost = budget.mock.callCount();
    },
  );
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
  budget.mock.restore();
  assert.equal(stopsBeforeCost, 0);
  assert.equal(session.cost, 2.9);
  assert.equal((await lastRun()).costUsd, 2.9);
  assert.deepEqual(launches, [{ resumeId: undefined, budgetUsd: 3 }]);

  await assert.rejects(stream.sendStream(ID, KEY, "one more question"), {
    code: "cap-reached",
  });
  await assertReviewAccounts();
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
  await stopCheckedReview(ID);
  assert.equal(svc.prReviewTools.streamAlive(KEY), false);
  await assert.rejects(stream.sendStream(ID, KEY, "hello"), {
    code: "unknown-session",
  });
  await assertReviewAccounts();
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
  assert.equal(status.unsent, null);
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
  await stopCheckedReview(answered);

  const stopped = "acme__api__19";
  await start(19);
  await waitFor(
    async () => (await runOf(stopped)).status === "waiting",
    5000,
    "waiting on the question",
  );
  await stopCheckedReview(stopped);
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
  await stopCheckedReview(id);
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
  guard.killFakeStream(pid);
  await waitFor(
    async () => (await run()).status === "failed",
    5000,
    "run failed after the exit",
  );
  assert.match((await run()).error ?? "", /Run the review again/);
});

const accounts = await import("./claude-accounts.js");
const { modelTools } = await import("./session-model.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const { writeReviewRun, writeReviewSession } =
  await import("../../store/review.store.js");

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "44444444-4444-4444-8444-444444444444";
const ACCOUNT_C = "55555555-5555-4555-8555-555555555555";
const ACCOUNT_D = "66666666-6666-4666-8666-666666666666";
for (const id of [ACCOUNT_A, ACCOUNT_B, ACCOUNT_C, ACCOUNT_D]) {
  await accounts.upsertAccount({
    id,
    email: `${id.slice(0, 4)}@example.com`,
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accounts.accountDir(id), { recursive: true });
}

function setActive(id: string): void {
  setOrchestrationConfig({
    linearApiKey: "",
    port: 4700,
    activeClaudeAccountId: id,
  });
}

const SLOW_TURN = [
  { type: "text", text: "reviewing" },
  { type: "wait", ms: 800 },
  { type: "result", cost: 0.1 },
];
const LIMIT_END = [
  { type: "rate_limit", status: "rejected" },
  { type: "result", error: true, text: "usage limit", cost: 0.05 },
];
const MOVE_SCENARIOS: Record<number, object[]> = {
  74: [{ turns: [[QUESTION, { type: "result", cost: 0.1 }]] }],
  75: [{}],
  76: [{}],
  77: [{}],
  78: [{}],
  79: [{}],
  80: [{}],
  81: [{ turns: [LIMIT_END] }],
  82: [{}],
  83: [{}],
  84: [{}],
  85: [{}],
  86: [{ turns: [[QUESTION, { type: "result", cost: 0.1 }]] }],
  87: [{ turns: [[QUESTION, { type: "result", cost: 0.1 }]] }],
  88: [{}],
  89: [{}],
  90: [{ turns: [LIMIT_END] }],
  91: [{}],
  92: [{}],
  93: [{}],
  94: [{}],
  95: [{}],
  96: [{}],
  97: [{}],
  98: [{}],
  99: [{}],
  100: [{}],
  101: [{}],
  102: [{}],
  103: [{}],
  104: [{}],
  105: [{}],
  106: [{}],
  64: [{ turns: [LIMIT_END] }],
  71: [{ turns: [LIMIT_END] }],
  72: [{}],
  73: [{ turns: [LIMIT_END] }],
  68: [{}],
  69: [{}],
  70: [{}],
  66: [{}],
  67: [{ turns: [[QUESTION, ...LIMIT_END]] }],
  40: [{ turns: [SLOW_TURN] }],
  41: [
    {
      turns: [
        [
          { type: "ask", tool: "Bash", input: { command: "ls" } },
          { type: "result", cost: 0.1 },
        ],
      ],
    },
  ],
  42: [{ turns: [[QUESTION, { type: "result", cost: 0.1 }]] }],
  43: [{ turns: [SLOW_TURN] }],
  44: [
    {
      turns: [
        [
          { type: "text", text: "reviewing" },
          { type: "wait", ms: 500 },
          { type: "result", cost: 0.1 },
        ],
        [
          { type: "text", text: "the tests" },
          { type: "wait", ms: 300 },
          { type: "result", cost: 0.2 },
        ],
      ],
    },
  ],
  45: [{}],
  46: [
    {
      turns: [
        [
          { type: "rate_limit", status: "rejected" },
          { type: "result", error: true, text: "usage limit", cost: 0.05 },
        ],
      ],
    },
  ],
  47: [{ turns: [SLOW_TURN] }],
  48: [{}],
  49: [{}],
  50: [{}],
  53: [{}],
  55: [{}],
  56: [
    {
      turns: [
        [
          { type: "text", text: "reviewing" },
          { type: "wait", ms: 6000 },
          { type: "result", cost: 0.1 },
        ],
      ],
    },
  ],
  57: [{}],
  58: [{}],
  59: [{}],
  60: [{}],
  61: [{ clearIds: [CLEARED_SID] }],
  62: [{ turns: [[QUESTION, { type: "wait" }]] }],
  63: [
    {
      turns: [
        [
          { type: "ask", tool: "Bash", input: { command: "ls" } },
          { type: "wait" },
        ],
      ],
    },
  ],
  54: [
    {
      turns: [
        [
          { type: "rate_limit", status: "rejected" },
          { type: "result", error: true, text: "usage limit", cost: 0.05 },
        ],
      ],
    },
  ],
  51: [
    {
      turns: [
        SLOW_TURN,
        [
          { type: "text", text: "late" },
          { type: "result", cost: 0.1 },
        ],
      ],
    },
  ],
  52: [
    {
      turns: [
        [
          { type: "rate_limit", status: "rejected" },
          { type: "wait", ms: 800 },
          { type: "result", error: true, text: "usage limit", cost: 0.05 },
        ],
      ],
    },
  ],
};
const moveLaunches: {
  reviewId: string;
  accountId: string;
  resumeId?: string;
  model: string;
  effort: string;
}[] = [];
const baseLaunch = svc.prReviewTools.launch;
Object.assign(svc.prReviewTools, {
  launch: (input: Parameters<typeof baseLaunch>[0]) => {
    reviewIds.add(input.reviewId);
    const number = Number(input.reviewId.split("__").at(-1));
    if (!(number in MOVE_SCENARIOS)) return baseLaunch(input);
    const nth = moveLaunches.filter(
      (l) => l.reviewId === input.reviewId,
    ).length;
    const scenario = path.join(
      cwd,
      `move-${String(number)}-${String(nth)}.json`,
    );
    fs.writeFileSync(
      scenario,
      JSON.stringify({
        sessionId: CLAUDE_SID,
        ...MOVE_SCENARIOS[number]?.[nth],
      }),
    );
    moveLaunches.push({
      reviewId: input.reviewId,
      accountId: input.accountId,
      resumeId: input.resumeId,
      model: input.model,
      effort: input.effort,
    });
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

const idOf = (number: number) => `acme__api__${String(number)}`;
const keyOf = (number: number) => `review:${idOf(number)}`;
const launchesOf = (number: number) =>
  moveLaunches.filter((l) => l.reviewId === idOf(number));
const alive = (number: number) => svc.prReviewTools.streamAlive(keyOf(number));
const busy = (number: number) => svc.prReviewTools.streamBusy(keyOf(number));

function startPr(number: number, accountId?: string) {
  return svc.startReview({
    owner: "acme",
    repo: "api",
    number,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 5,
    ...(accountId !== undefined && { accountId }),
  });
}

function idle(number: number): Promise<void> {
  return waitFor(
    async () =>
      (await svc.getReview(idOf(number))).state === "live" &&
      alive(number) &&
      !busy(number),
    5000,
    "idle child",
  );
}

function applied(number: number, accountId: string): Promise<void> {
  return waitFor(
    async () =>
      (await svc.getReview(idOf(number))).claudeAccountId === accountId &&
      !alive(number),
    5000,
    "pick applied at the turn end",
  );
}

function childGot(number: number, nth: number, text: string): boolean {
  const log = path.join(cwd, `move-${String(number)}-${String(nth)}.json.log`);
  return (
    fs.existsSync(log) &&
    fs.readFileSync(log, "utf8").includes(JSON.stringify(text).slice(1, -1))
  );
}

test("a pick during an answer, a tool call or an open question is queued and the next launch uses it", async () => {
  setActive(ACCOUNT_A);
  const cases: [number, Parameters<typeof stream.answerStream>[3] | null][] = [
    [40, null],
    [41, { choice: "allow_once" }],
    [42, { choice: "answer", answers: { "Review the tests too?": "Yes" } }],
  ];
  for (const [number, answer] of cases) {
    await startPr(number);
    await waitFor(() => Promise.resolve(busy(number)), 5000, "turn runs");
    assert.equal(
      await svc.moveReviewAccount(idOf(number), ACCOUNT_B),
      "queued",
    );
    const queued = await svc.getReview(idOf(number));
    assert.equal(queued.pendingClaudeAccountId, ACCOUNT_B);
    assert.equal(queued.claudeAccountId, undefined);
    assert.equal(alive(number), true);
    if (answer !== null) {
      await waitFor(
        () =>
          Promise.resolve(
            stream.streamStatus(idOf(number), keyOf(number)).requests.length ===
              1,
          ),
        5000,
        "request open",
      );
      const [request] = stream.streamStatus(
        idOf(number),
        keyOf(number),
      ).requests;
      await stream.answerStream(
        idOf(number),
        keyOf(number),
        request.id,
        answer,
      );
    }
    await applied(number, ACCOUNT_B);
    assert.equal(
      (await svc.getReview(idOf(number))).pendingClaudeAccountId,
      undefined,
    );
    await stream.sendStream(idOf(number), keyOf(number), "go on");
    assert.deepEqual(
      launchesOf(number).map((l) => [l.accountId, l.resumeId]),
      [
        [ACCOUNT_A, undefined],
        [ACCOUNT_B, CLAUDE_SID],
      ],
    );
    await stopCheckedReview(idOf(number));
  }
});

test("two picks during one turn apply the last one once", async () => {
  await startPr(43);
  await waitFor(() => Promise.resolve(busy(43)), 5000, "turn runs");
  assert.equal(await svc.moveReviewAccount(idOf(43), ACCOUNT_B), "queued");
  assert.equal(await svc.moveReviewAccount(idOf(43), ACCOUNT_C), "queued");
  assert.equal(
    (await svc.getReview(idOf(43))).pendingClaudeAccountId,
    ACCOUNT_C,
  );
  await applied(43, ACCOUNT_C);
  await stream.sendStream(idOf(43), keyOf(43), "go on");
  assert.deepEqual(
    launchesOf(43).map((l) => l.accountId),
    [ACCOUNT_A, ACCOUNT_C],
  );
  await stopCheckedReview(idOf(43));
});

test("a message held at the turn end with a pick queued runs its turn on the old child, then the pick applies", async () => {
  await startPr(44);
  await waitFor(() => Promise.resolve(busy(44)), 5000, "turn runs");
  assert.equal(await svc.moveReviewAccount(idOf(44), ACCOUNT_B), "queued");
  assert.equal(
    await stream.sendStream(idOf(44), keyOf(44), "check the tests too"),
    "queued",
  );
  await applied(44, ACCOUNT_B);
  const session = await svc.getReview(idOf(44));
  assert.ok(Math.abs((session.cost ?? 0) - 0.3) < 1e-9);
  assert.equal(session.runs.at(-1)?.status, "waiting");
  assert.equal(childGot(44, 0, "check the tests too"), true);
  assert.equal(launchesOf(44).length, 1);
  await stopCheckedReview(idOf(44));
});

test("an unpinned review shows the account of its live child, a pick of the new active account moves it, and a review with no child records the pick", async () => {
  setActive(ACCOUNT_A);
  await startPr(45);
  await idle(45);
  setActive(ACCOUNT_B);
  const before = svc.reviewView(await svc.getReview(idOf(45)));
  assert.equal(before.claudeAccountId, ACCOUNT_A);
  assert.equal(before.accountPinned, false);

  assert.equal(await svc.moveReviewAccount(idOf(45), ACCOUNT_B), "moved");
  assert.equal(alive(45), false);
  const moved = svc.reviewView(await svc.getReview(idOf(45)));
  assert.equal(moved.claudeAccountId, ACCOUNT_B);
  assert.equal(moved.accountPinned, true);

  assert.equal(await svc.moveReviewAccount(idOf(45), ACCOUNT_C), "moved");
  assert.equal((await readReviewSession(idOf(45)))?.claudeAccountId, ACCOUNT_C);
  await stream.sendStream(idOf(45), keyOf(45), "go on");
  assert.deepEqual(
    launchesOf(45).map((l) => [l.accountId, l.resumeId]),
    [
      [ACCOUNT_A, undefined],
      [ACCOUNT_C, CLAUDE_SID],
    ],
  );
  await idle(45);
  assert.equal(await svc.moveReviewAccount(idOf(45), ACCOUNT_C), "same");
  assert.equal(alive(45), true);
  assert.equal(launchesOf(45).length, 2);
  await stopCheckedReview(idOf(45));
  setActive(ACCOUNT_A);
});

test("a pick while the review waits on a usage limit moves it at once and sends the continue prompt on the new account", async () => {
  await startPr(46);
  await idle(46);
  assert.equal(await svc.moveReviewAccount(idOf(46), ACCOUNT_B), "moved");
  await waitFor(
    () => Promise.resolve(childGot(46, 1, "Continue.")),
    5000,
    "continue prompt on the new child",
  );
  assert.deepEqual(
    launchesOf(46).map((l) => [l.accountId, l.resumeId]),
    [
      [ACCOUNT_A, undefined],
      [ACCOUNT_B, CLAUDE_SID],
    ],
  );
  await stopCheckedReview(idOf(46));
});

test("a pick during a turn that hits a usage limit is queued and the turn end moves it with the continue prompt", async () => {
  await startPr(52);
  await waitFor(() => Promise.resolve(busy(52)), 5000, "turn runs");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await svc.moveReviewAccount(idOf(52), ACCOUNT_B), "queued");
  assert.equal(alive(52), true);
  await waitFor(
    () => Promise.resolve(childGot(52, 1, "Continue.")),
    5000,
    "continue prompt on the new child",
  );
  assert.deepEqual(
    launchesOf(52).map((l) => [l.accountId, l.resumeId]),
    [
      [ACCOUNT_A, undefined],
      [ACCOUNT_B, CLAUDE_SID],
    ],
  );
  assert.notEqual(
    (await svc.getReview(idOf(52))).runs.at(-1)?.status,
    "failed",
  );
  await stopCheckedReview(idOf(52));
});

function signal() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test("a pick after the first message while starting waits for the turn to end", async () => {
  const id = idOf(74);
  const key = keyOf(74);
  const sent = signal();
  const release = signal();
  const { startStream } = svc.prReviewTools;
  svc.prReviewTools.startStream = async (...args) => {
    const result = await startStream(...args);
    sent.release();
    await release.promise;
    return result;
  };
  try {
    await startPr(74, ACCOUNT_A);
    await sent.promise;
    assert.equal((await svc.getReview(id)).state, "starting");
    assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    assert.equal(launchesOf(74)[0].accountId, ACCOUNT_A);
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
    assert.equal(alive(74), true);
  } finally {
    svc.prReviewTools.startStream = startStream;
    release.release();
  }
  await waitFor(
    async () =>
      (await svc.getReview(id)).state === "live" &&
      stream.streamStatus(id, key).requests.length === 1,
    5000,
    "first question",
  );
  const [request] = stream.streamStatus(id, key).requests;
  await stream.answerStream(id, key, request.id, {
    choice: "answer",
    answers: { "Review the tests too?": "Yes" },
  });
  await applied(74, ACCOUNT_B);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

async function pickDuringSetup(number: number, fail: boolean) {
  const id = idOf(number);
  const preparing = signal();
  const release = signal();
  const { prepareWorktree } = svc.prReviewTools;
  svc.prReviewTools.prepareWorktree = async (...args) => {
    preparing.release();
    await release.promise;
    if (fail) throw new Error("Worktree setup failed");
    return prepareWorktree(...args);
  };
  try {
    await startPr(number, ACCOUNT_A);
    await preparing.promise;
    assert.equal(alive(number), false);
    assert.equal(busy(number), false);
    assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
  } finally {
    svc.prReviewTools.prepareWorktree = prepareWorktree;
    release.release();
  }
}

test("a pick during worktree setup applies to the first launch", async () => {
  await pickDuringSetup(75, false);
  await idle(75);
  assert.equal(launchesOf(75)[0].accountId, ACCOUNT_B);
  assert.equal(
    (await svc.getReview(idOf(75))).pendingClaudeAccountId,
    undefined,
  );
  await stopCheckedReview(idOf(75));
});

test("a pick queued before worktree setup fails applies on the next start", async () => {
  const id = idOf(76);
  await pickDuringSetup(76, true);
  await waitFor(
    async () => (await svc.getReview(id)).state === "stopped",
    5000,
    "failed launch",
  );
  assert.equal((await svc.getReview(id)).runs.at(-1)?.status, "failed");
  assert.equal(launchesOf(76).length, 0);
  await startPr(76);
  await idle(76);
  assert.equal(launchesOf(76)[0].accountId, ACCOUNT_B);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

for (const [number, target, refused, scenario] of [
  [77, ACCOUNT_C, false, "a replacement pick"],
  [78, ACCOUNT_A, false, "a cancellation"],
  [79, ACCOUNT_C, true, "a replacement when the original pick is refused"],
] as const) {
  test(`pending validation preserves ${scenario}`, async () => {
    const id = idOf(number);
    const checking = signal();
    const release = signal();
    const { chosenAccountRefusal } = svc.prReviewTools;
    svc.prReviewTools.chosenAccountRefusal = async (account) => {
      if (account === ACCOUNT_B) {
        checking.release();
        await release.promise;
        if (refused) return "account-unknown";
      }
      return chosenAccountRefusal(account);
    };
    try {
      await pickDuringSetup(number, false);
      await checking.promise;
      assert.equal(await svc.moveReviewAccount(id, target), "queued");
    } finally {
      svc.prReviewTools.chosenAccountRefusal = chosenAccountRefusal;
      release.release();
    }
    await idle(number);
    assert.equal(launchesOf(number)[0].accountId, target);
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
    await stopCheckedReview(id);
  });
}

test("a pick compares against the account written during validation before the child starts", async () => {
  const id = idOf(85);
  const checking = signal();
  const validating = signal();
  const written = signal();
  const begin = signal();
  const { chosenAccountRefusal, assertUsableAccount, launch } =
    svc.prReviewTools;
  svc.prReviewTools.chosenAccountRefusal = async (account) => {
    checking.release();
    await validating.promise;
    return chosenAccountRefusal(account);
  };
  svc.prReviewTools.launch = async (input) => {
    written.release();
    await begin.promise;
    return launch(input);
  };
  try {
    await pickDuringSetup(85, false);
    await checking.promise;
    svc.prReviewTools.assertUsableAccount = async (...args) => {
      validating.release();
      await written.promise;
      return assertUsableAccount(...args);
    };
    assert.equal(await svc.moveReviewAccount(id, ACCOUNT_A), "queued");
    const session = await svc.getReview(id);
    assert.equal(alive(85), false);
    assert.equal(session.claudeAccountId, ACCOUNT_B);
    assert.equal(session.pendingClaudeAccountId, ACCOUNT_A);
  } finally {
    svc.prReviewTools.chosenAccountRefusal = chosenAccountRefusal;
    svc.prReviewTools.assertUsableAccount = assertUsableAccount;
    svc.prReviewTools.launch = launch;
    validating.release();
    begin.release();
  }
  await applied(85, ACCOUNT_A);
  assert.equal(launchesOf(85)[0].accountId, ACCOUNT_B);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

function pauseSecondSessionRead(
  t: TestContext,
  id: string,
  pause: () => Promise<void>,
) {
  const { readFile } = fs.promises;
  let reads = 0;
  return t.mock.method(
    fs.promises,
    "readFile",
    async (...args: Parameters<typeof readFile>) => {
      const data = await readFile(...args);
      if (args[0] === insideReviews(id, "session.json") && ++reads === 2)
        await pause();
      return data;
    },
  );
}

for (const [number, scenario, target] of [
  [88, "the active account changes after launch preparation", ACCOUNT_B],
  [89, "the first launch writes a queued pick during a pick back", ACCOUNT_A],
  [90, "the pick pins the captured account at a usage limit", ACCOUNT_A],
] as const) {
  test(`the child account agrees with the stored pick when ${scenario}`, async (t) => {
    const id = idOf(number);
    const checking = signal();
    const commit = signal();
    const captured = signal();
    const begin = signal();
    const { launch, chosenAccountRefusal } = svc.prReviewTools;
    svc.prReviewTools.launch = async (input) => {
      if (input.reviewId !== id) return launch(input);
      captured.release();
      await begin.promise;
      return launch(input);
    };
    let reply;
    try {
      setActive(ACCOUNT_A);
      if (number === 89) {
        svc.prReviewTools.chosenAccountRefusal = async (account) => {
          checking.release();
          await commit.promise;
          return chosenAccountRefusal(account);
        };
        await pickDuringSetup(number, false);
        await checking.promise;
        const reads = pauseSecondSessionRead(t, id, async () => {
          commit.release();
          await captured.promise;
        });
        try {
          reply = await svc.moveReviewAccount(id, target);
        } finally {
          reads.mock.restore();
        }
      } else {
        await startPr(number);
        await captured.promise;
        setActive(target);
        reply = await svc.moveReviewAccount(id, target);
      }
    } finally {
      svc.prReviewTools.launch = launch;
      svc.prReviewTools.chosenAccountRefusal = chosenAccountRefusal;
      setActive(ACCOUNT_A);
      commit.release();
      begin.release();
    }
    await waitFor(
      async () => {
        const session = await svc.getReview(id);
        return (
          session.state === "live" &&
          session.pendingClaudeAccountId === undefined &&
          !busy(number)
        );
      },
      5000,
      "first turn and queued pick settled",
    );
    if (number === 90) {
      assert.equal(alive(number), true);
      assert.equal(launchesOf(number).length, 1);
    }
    await stream.sendStream(id, keyOf(number), "go on");
    await idle(number);
    const stored = await readReviewSession(id);
    assert.equal(stored?.claudeAccountId, launchesOf(number).at(-1)?.accountId);
    assert.equal(stored?.claudeAccountId, target);
    assert.equal(stored?.pendingClaudeAccountId, undefined);
    assert.equal(reply, "queued");
    if (number === 90) assert.equal(launchesOf(number).length, 1);
    await stopCheckedReview(id);
  });
}

async function holdFirstTurnEnd(
  number: number,
  action: (finishLaunch: () => Promise<void>) => Promise<void>,
  beforeStart?: () => Promise<void>,
) {
  const id = idOf(number);
  const ready = signal();
  const begin = signal();
  const ended = signal();
  const release = signal();
  const { startStream, launchReview } = svc.prReviewTools;
  const finished = signal();
  svc.prReviewTools.launchReview = (...args) =>
    launchReview(...args).finally(finished.release);
  const port = svc.reviewStreamPort;
  const setState = port.setState.bind(port);
  port.setState = async (...args) => {
    const done =
      args[0] === id &&
      !busy(number) &&
      (args[2] === "idle" || args[2] === "usage_limit_wait");
    try {
      return await setState(...args);
    } finally {
      if (done) ended.release();
    }
  };
  svc.prReviewTools.startStream = async (...args) => {
    ready.release();
    await begin.promise;
    await startStream(...args);
    await release.promise;
  };
  try {
    await startPr(number, ACCOUNT_A);
    await ready.promise;
    await beforeStart?.();
    begin.release();
    await ended.promise;
    assert.equal((await svc.getReview(id)).state, "starting");
    await action(() => {
      release.release();
      return finished.promise;
    });
  } finally {
    begin.release();
    port.setState = setState;
    svc.prReviewTools.startStream = startStream;
    svc.prReviewTools.launchReview = launchReview;
    release.release();
  }
}

async function idleReviewOnA(number: number, tmux: boolean) {
  const id = idOf(number);
  await holdFirstTurnEnd(number, (finishLaunch) => finishLaunch());
  assert.equal(alive(number), true);
  assert.equal(busy(number), false);
  assert.equal(launchesOf(number)[0].accountId, ACCOUNT_A);
  if (tmux) {
    await stream.stopStream(keyOf(number));
    await writeReviewSession({
      ...(await svc.getReview(id)),
      runtime: "tmux",
      tmuxSession: `dsp-pr-acme-api-${String(number)}`,
    });
  }
  return svc.getReview(id);
}

for (const [number, action, tmux] of [
  [92, "runAgain", false],
  [93, "reReview", false],
  [94, "runAgain", true],
] as const) {
  test(`${action} setup failure after picking a new account leaves no ${tmux ? "tmux" : "stream"} child on the old account`, async () => {
    const session = await idleReviewOnA(number, tmux);
    const { id } = session;
    const { reviewComments, reviewThreads, commitExists } = svc.prReviewTools;
    const { kill } = doneStopTools;
    const failure = new Error("Review setup failed");
    const killed: (string | undefined)[] = [];
    doneStopTools.kill = (name) => {
      killed.push(name);
      return Promise.resolve();
    };
    svc.prReviewTools.reviewThreads = () =>
      Promise.resolve({
        truncated: false,
        threads: [
          {
            id: "PRRT_open",
            isResolved: false,
            isOutdated: false,
            path: "src/a.ts",
            line: 2,
            originalLine: 2,
            comments: [
              {
                id: 1,
                reviewId: null,
                originalCommit: "b".repeat(40),
                author: "yash",
                isBot: false,
                body: "Check this line",
                createdAt: "2026-01-05T10:00:00Z",
                inReplyTo: null,
              },
            ],
          },
        ],
      });
    svc.prReviewTools.reviewComments = () => Promise.reject(failure);
    svc.prReviewTools.commitExists = () => Promise.reject(failure);
    try {
      await assert.rejects(svc[action](id, { accountId: ACCOUNT_C }), failure);
      await assertReviewAccounts();
      const stored = await readReviewSession(id);
      assert.equal(stored?.state, "live");
      assert.equal(stored.runs.length, session.runs.length + 1);
      assert.equal(stored.runs.at(-1)?.status, "failed");
      assert.equal(stored.runs.at(-1)?.error, String(failure));
      assert.equal(stored.claudeAccountId, ACCOUNT_C);
      if (tmux) assert.deepEqual(killed, [session.tmuxSession]);
      if (alive(number))
        assert.equal(
          stream.streamAccountId(keyOf(number)),
          stored.claudeAccountId,
        );
      await svc.sendReviewInput(id, "go on", []);
      assert.equal(launchesOf(number).at(-1)?.accountId, ACCOUNT_C);
      assert.equal(
        stream.streamAccountId(keyOf(number)),
        (await readReviewSession(id))?.claudeAccountId,
      );
    } finally {
      svc.prReviewTools.reviewComments = reviewComments;
      svc.prReviewTools.reviewThreads = reviewThreads;
      svc.prReviewTools.commitExists = commitExists;
      doneStopTools.kill = kill;
      await stopCheckedReview(id);
    }
  });
}

for (const [number, tmux] of [
  [95, false],
  [96, true],
] as const) {
  test(`a ${tmux ? "tmux" : "stream"} stop failure before picking a new account leaves the review unchanged`, async () => {
    const session = await idleReviewOnA(number, tmux);
    const { stopStream } = svc.prReviewTools;
    const { kill } = doneStopTools;
    const failure = new Error("Cannot stop review");
    if (tmux) doneStopTools.kill = () => Promise.reject(failure);
    else svc.prReviewTools.stopStream = () => Promise.reject(failure);
    try {
      await assert.rejects(
        svc.runAgain(session.id, { accountId: ACCOUNT_C }),
        failure,
      );
      await assertReviewAccounts();
      assert.deepEqual(await readReviewSession(session.id), session);
    } finally {
      doneStopTools.kill = kill;
      svc.prReviewTools.stopStream = stopStream;
      await stopCheckedReview(session.id);
    }
  });
}

test("a successful tmux rerun with a pick stops the old session once and launches the new account", async () => {
  const session = await idleReviewOnA(97, true);
  const { kill } = doneStopTools;
  const { reviewComments, stopStream } = svc.prReviewTools;
  const order: string[] = [];
  svc.prReviewTools.reviewComments = (...args) => {
    order.push("context");
    return reviewComments(...args);
  };
  svc.prReviewTools.stopStream = (...args) => {
    order.push("stop");
    return stopStream(...args);
  };
  const killed: (string | undefined)[] = [];
  doneStopTools.kill = (name) => {
    order.push("kill");
    killed.push(name);
    return Promise.resolve();
  };
  try {
    const moved = await svc.runAgain(session.id, { accountId: ACCOUNT_C });
    assert.deepEqual(order, ["kill", "context", "stop"]);
    assert.deepEqual(killed, [session.tmuxSession]);
    assert.equal(moved.runtime, "stream");
    assert.equal(moved.tmuxSession, undefined);
    assert.equal(moved.runs.at(-1)?.costAtStartUsd, 0);
    assert.equal(moved.claudeAccountId, ACCOUNT_C);
    assert.equal(stream.streamAccountId(keyOf(97)), ACCOUNT_C);
  } finally {
    svc.prReviewTools.reviewComments = reviewComments;
    svc.prReviewTools.stopStream = stopStream;
    doneStopTools.kill = kill;
    await stopCheckedReview(session.id);
  }
});

for (const [number, action] of [
  [98, "runAgain"],
  [99, "reReview"],
] as const) {
  test(`Start refuses while ${action} holds the run lock`, async () => {
    const { id } = await idleReviewOnA(number, false);
    const { prState } = svc.prReviewTools;
    const checking = signal();
    const release = signal();
    const failure = new Error("PR check failed");
    svc.prReviewTools.prState = async () => {
      checking.release();
      await release.promise;
      throw failure;
    };
    const running = svc[action](id);
    try {
      await checking.promise;
      await assert.rejects(startPr(number, ACCOUNT_C), { code: "review-busy" });
      await assertReviewAccounts();
    } finally {
      svc.prReviewTools.prState = prState;
      release.release();
      await assert.rejects(running, failure);
      await assertReviewAccounts();
      await stopCheckedReview(id);
    }
  });
}

for (const [number, runtime] of [
  [100, "tmux"],
  [101, "stream"],
  [102, "absent"],
] as const) {
  test(`a setup failure with a matching pick leaves the ${runtime} child unchanged`, async () => {
    const session = await idleReviewOnA(number, runtime === "tmux");
    if (runtime === "absent") await stream.stopStream(keyOf(number));
    const { reviewComments, stopStream } = svc.prReviewTools;
    const { kill } = doneStopTools;
    const failure = new Error("Cannot read comments");
    let stops = 0;
    svc.prReviewTools.reviewComments = () => Promise.reject(failure);
    svc.prReviewTools.stopStream = (...args) => {
      stops++;
      return stopStream(...args);
    };
    doneStopTools.kill = () => {
      stops++;
      return Promise.resolve();
    };
    try {
      await assert.rejects(
        svc.runAgain(session.id, { accountId: ACCOUNT_A }),
        failure,
      );
      await assertReviewAccounts();
      assert.equal(stops, 0);
      const stored = await svc.getReview(session.id);
      assert.equal(stored.runtime, session.runtime);
      assert.equal(stored.tmuxSession, session.tmuxSession);
      assert.equal(stored.runs.at(-1)?.status, "failed");
      assert.equal(alive(number), runtime === "stream");
    } finally {
      svc.prReviewTools.stopStream = stopStream;
      svc.prReviewTools.reviewComments = reviewComments;
      doneStopTools.kill = kill;
      await stopCheckedReview(session.id);
    }
  });
}

test("a failed run save after moving from tmux preserves the previous cost through the next turn", async (t) => {
  const session = await idleReviewOnA(103, true);
  const { id } = session;
  const previous = session.runs.at(-1)!;
  await writeReviewRun(id, { ...previous, costUsd: 1.5 });
  const { mkdir } = fs.promises;
  const failure = new Error("Cannot create run directory");
  const dirs = t.mock.method(
    fs.promises,
    "mkdir",
    (...args: Parameters<typeof mkdir>) => {
      if (
        typeof args[0] === "string" &&
        path.basename(args[0]) !== previous.id &&
        path.dirname(args[0]) === insideReviews(id, "runs")
      )
        return Promise.reject(failure);
      return mkdir(...args);
    },
  );
  const port = svc.reviewStreamPort;
  const addCost = port.addCost.bind(port);
  const charged = signal();
  const costs = t.mock.method(
    port,
    "addCost",
    async (...args: Parameters<typeof addCost>) => {
      await addCost(...args);
      if (args[0] === id) charged.release();
    },
  );
  try {
    await assert.rejects(svc.runAgain(id, { accountId: ACCOUNT_C }), failure);
    await assertReviewAccounts();
    const migrated = await svc.getReview(id);
    assert.equal(migrated.runtime, "stream");
    assert.equal(migrated.runs.length, session.runs.length);
    assert.equal(migrated.claudeAccountId, ACCOUNT_C);
    await svc.sendReviewInput(id, "go on", []);
    await charged.promise;
    const updated = await svc.getReview(id);
    assert.equal(updated.runs.at(-1)?.costUsd, 1.5 + (updated.cost ?? 0));
    assert.equal(updated.runs.at(-1)?.costAtStartUsd, -1.5);
  } finally {
    dirs.mock.restore();
    costs.mock.restore();
    await stopCheckedReview(id);
  }
});

for (const [number, source] of [
  [104, "chat"],
  [105, "header"],
] as const) {
  test(`a failed idle stop leaves the stored account unchanged for a ${source} pick`, async () => {
    const { id } = await idleReviewOnA(number, false);
    const { stopStream } = svc.prReviewTools;
    const failure = new Error("Child refused to stop");
    svc.prReviewTools.stopStream = () => Promise.reject(failure);
    try {
      if (source === "chat") {
        await assert.rejects(svc.moveReviewAccount(id, ACCOUNT_C), failure);
        await assertReviewAccounts();
      } else {
        const result = await svc.applyReviewAccountChoice("idle", ACCOUNT_C);
        assert.ok(
          result.skipped.some((r) => r.cardId === id && r.reason === "error"),
        );
      }
      assert.equal((await readReviewSession(id))?.claudeAccountId, ACCOUNT_A);
      assert.equal(alive(number), true);
    } finally {
      svc.prReviewTools.stopStream = stopStream;
      await stopCheckedReview(id);
    }
  });
}

test("Start stops a child left by failed launch cleanup before changing the pin", async () => {
  const id = idOf(106);
  const { startStream, stopStream, launchReview } = svc.prReviewTools;
  const finished = signal();
  svc.prReviewTools.launchReview = (...args) =>
    launchReview(...args).finally(finished.release);
  svc.prReviewTools.startStream = async (...args) => {
    await startStream(...args);
    throw new Error("Launch failed after startup");
  };
  svc.prReviewTools.stopStream = () => Promise.reject(new Error("Stop failed"));
  try {
    await startPr(106, ACCOUNT_A);
    await finished.promise;
    assert.equal((await svc.getReview(id)).state, "stopped");
    assert.equal(stream.streamAccountId(keyOf(106)), ACCOUNT_A);
  } finally {
    svc.prReviewTools.launchReview = launchReview;
    svc.prReviewTools.stopStream = stopStream;
    svc.prReviewTools.startStream = startStream;
  }
  try {
    await startPr(106, ACCOUNT_C);
    await assertReviewAccounts();
    await idle(106);
    assert.equal(stream.streamAccountId(keyOf(106)), ACCOUNT_C);
  } finally {
    await stopCheckedReview(id);
  }
});

test("a pick after the first turn ended applies when startup finishes", async () => {
  const id = idOf(80);
  await holdFirstTurnEnd(80, async () => {
    assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    assert.equal(alive(80), true);
  });
  await applied(80, ACCOUNT_B);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

test("a usage limit before live continues on the queued account after startup", async () => {
  const id = idOf(81);
  await holdFirstTurnEnd(
    81,
    async () => {
      assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
      assert.equal(alive(81), true);
    },
    async () => {
      assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    },
  );
  await waitFor(
    () => Promise.resolve(childGot(81, 1, "Continue.")),
    5000,
    "continue prompt",
  );
  assert.deepEqual(
    launchesOf(81).map((l) => l.accountId),
    [ACCOUNT_A, ACCOUNT_B],
  );
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

test("startup finishing during pick validation applies the pick after unlocking", async () => {
  const id = idOf(82);
  await holdFirstTurnEnd(82, async (finishLaunch) => {
    const { assertUsableAccount } = svc.prReviewTools;
    svc.prReviewTools.assertUsableAccount = async (...args) => {
      await finishLaunch();
      await idle(82);
      return assertUsableAccount(...args);
    };
    try {
      assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    } finally {
      svc.prReviewTools.assertUsableAccount = assertUsableAccount;
    }
  });
  await applied(82, ACCOUNT_B);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

for (const [number, phase] of [
  [83, "after launch"],
  [84, "after unlocking"],
] as const) {
  test(`a failed queued switch ${phase} keeps the review live and the pick queued`, async () => {
    const id = idOf(number);
    const handled = signal();
    const { stopStream, assertUsableAccount } = svc.prReviewTools;
    const { warn } = console;
    const failure = "Cannot stop the review child";
    let logged = false;
    let attempted = false;
    try {
      await holdFirstTurnEnd(number, async (finishLaunch) => {
        if (phase === "after unlocking") {
          svc.prReviewTools.assertUsableAccount = async (...args) => {
            await finishLaunch();
            await idle(number);
            return assertUsableAccount(...args);
          };
        }
        console.warn = (...args: unknown[]) => {
          if (!String(args[0]).includes(failure)) return warn(...args);
          logged = true;
          handled.release();
        };
        svc.prReviewTools.stopStream = async (...args) => {
          if (args[0] !== keyOf(number)) return stopStream(...args);
          if (!attempted) {
            attempted = true;
            throw new Error(failure);
          }
          await stopStream(...args);
          handled.release();
        };
        assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
      });
      await handled.promise;
      const session = await svc.getReview(id);
      assert.equal(session.state, "live");
      assert.notEqual(session.runs.at(-1)?.status, "failed");
      assert.equal(alive(number), true);
      assert.equal(session.pendingClaudeAccountId, ACCOUNT_B);
      assert.equal(logged, true);
    } finally {
      console.warn = warn;
      svc.prReviewTools.stopStream = stopStream;
      svc.prReviewTools.assertUsableAccount = assertUsableAccount;
    }
    await stream.sendStream(id, keyOf(number), "go on");
    await applied(number, ACCOUNT_B);
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
    await stopCheckedReview(id);
  });
}

async function duringMergedStop(
  number: number,
  action: (stop: () => Promise<void>, release: () => void) => Promise<void>,
  failure?: Error,
) {
  const paused = signal();
  const { terminate } = doneStopTools;
  const finish = signal();
  const { removeWorktree, stopStream, resolvePrItem } = svc.prReviewTools;
  svc.prReviewTools.resolvePrItem = () => Promise.resolve(true);
  let stopping: ReturnType<typeof svc.stopReview> | undefined;
  const pauseStop = async () => {
    paused.release();
    await finish.promise;
    if (failure) throw failure;
  };
  if (failure) doneStopTools.terminate = pauseStop;
  else svc.prReviewTools.removeWorktree = pauseStop;
  try {
    await action(() => {
      stopping = svc.stopReview(idOf(number), "merged");
      return paused.promise;
    }, finish.release);
    assert.ok(stopping);
    await paused.promise;
  } finally {
    finish.release();
    doneStopTools.terminate = terminate;
    svc.prReviewTools.resolvePrItem = resolvePrItem;
    svc.prReviewTools.removeWorktree = removeWorktree;
    svc.prReviewTools.stopStream = stopStream;
    if (failure && stopping) {
      await assert.rejects(stopping, failure);
      await assertReviewAccounts();
    } else await stopping;
  }
  if (failure) return;
  const result = { launches: launchesOf(number).length, alive: alive(number) };
  if (result.alive) await stream.stopStream(keyOf(number));
  assert.deepEqual(result, { launches: 1, alive: false });
}

function stopDuringMove(stop: () => Promise<void>) {
  const { stopStream } = svc.prReviewTools;
  svc.prReviewTools.stopStream = async (...args) => {
    svc.prReviewTools.stopStream = stopStream;
    await stopStream(...args);
    await stop();
  };
}

async function moveDuringStop(number: number, failure?: Error) {
  await startPr(number, ACCOUNT_A);
  await idle(number);
  await duringMergedStop(
    number,
    async (stop, release) => {
      let paused = false;
      stopDuringMove(async () => {
        await stop();
        paused = true;
      });
      const moving = svc.moveReviewAccount(idOf(number), ACCOUNT_B);
      await waitFor(
        async () =>
          paused &&
          (await svc.getReview(idOf(number))).claudeAccountId === ACCOUNT_B,
        5000,
        "account written during the stop",
      );
      release();
      assert.equal(await moving, "moved");
    },
    failure,
  );
}

test("a merged stop during a move out of a usage limit wait prevents a new child", async () => {
  await moveDuringStop(64);
});

test("a move from a usage limit wait finishes after a merged stop chained behind a user stop", async (t) => {
  const id = idOf(73);
  await startPr(73, ACCOUNT_A);
  await idle(73);
  const finishUser = signal();
  await duringMergedStop(73, async (merge, release) => {
    const terminating = signal();
    t.mock.method(
      doneStopTools,
      "terminate",
      () => {
        terminating.release();
        return finishUser.promise;
      },
      { times: 1 },
    );
    let userStop: ReturnType<typeof svc.stopReview> | undefined;
    stopDuringMove(async () => {
      const stopping = svc.stopReview(id, "user");
      await terminating.promise;
      userStop = stopping;
    });
    const order: string[] = [];
    const moving = svc.moveReviewAccount(id, ACCOUNT_B).then((result) => {
      order.push("move");
      return result;
    });
    try {
      await waitFor(
        async () =>
          userStop !== undefined &&
          (await svc.getReview(id)).claudeAccountId === ACCOUNT_B,
        5000,
        "account written while the user stop runs",
      );
      assert.ok(userStop);
      const removing = merge();
      finishUser.release();
      assert.equal((await userStop).stoppedReason, "user");
      await removing;
      assert.equal(launchesOf(73).length, 1);
      assert.equal(alive(73), false);
      const merged = svc.stopReview(id, "merged").then((session) => {
        order.push("merged");
        return session;
      });
      release();
      assert.equal((await merged).stoppedReason, "merged");
      assert.equal(await moving, "moved");
      assert.deepEqual(order, ["merged", "move"]);
    } finally {
      finishUser.release();
    }
  });
});

test("a failed stop during a move out of a usage limit wait still sends Continue", async () => {
  try {
    await moveDuringStop(71, new Error("process termination failed"));
    await waitFor(
      () => Promise.resolve(childGot(71, 1, "Continue.")),
      5000,
      "continue prompt after a failed stop",
    );
    assert.equal(launchesOf(71)[1].accountId, ACCOUNT_B);
  } finally {
    await stopCheckedReview(idOf(71));
  }
});

for (const [number, failure] of [
  [68, undefined],
  [72, new Error("process termination failed")],
] as const) {
  const title = failure
    ? "a failed stop during the first launch lets the review start and send its kickoff"
    : "a merged stop while the first launch is preparing prevents the kickoff";
  test(title, async (t) => {
    const id = idOf(number);
    const gate = signal();
    const { launch } = svc.prReviewTools;
    const preparing = t.mock.method(
      svc.prReviewTools,
      "launch",
      async (input: Parameters<typeof launch>[0]) => {
        await gate.promise;
        return launch(input);
      },
    );
    const starts = t.mock.method(svc.prReviewTools, "startStream", {});
    await startPr(number, ACCOUNT_A);
    await waitFor(
      () => Promise.resolve(preparing.mock.callCount() === 1),
      5000,
      "launch preparing",
    );
    await duringMergedStop(
      number,
      async (stop) => {
        await stop();
        gate.release();
        await waitFor(
          () => Promise.resolve(launchesOf(number).length === 1),
          5000,
          "launch prepared during the stop",
        );
        assert.equal(starts.mock.callCount(), 0);
      },
      failure,
    );
    if (!failure) {
      const reads = t.mock.method(fs.promises, "readdir", {});
      const stateRead = () =>
        reads.mock.calls.find(
          (call) => call.arguments[0] === insideReviews(id, "posts"),
        );
      await waitFor(
        () => Promise.resolve(stateRead() !== undefined),
        5000,
        "launch checks the stored state after the stop",
      );
      await Promise.allSettled([Promise.resolve(stateRead()?.result)]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(starts.mock.callCount(), 0);
      assert.equal(alive(number), false);
      return;
    }
    try {
      await waitFor(
        async () =>
          (await svc.getReview(id)).state === "live" &&
          childGot(number, 0, "Review it."),
        5000,
        "live review with a kickoff after a failed stop",
      );
      assert.equal(starts.mock.callCount(), 1);
    } finally {
      await stopCheckedReview(id);
    }
  });
}

for (const [number, code] of [
  [69, "session-busy"],
  [70, "unknown-session"],
] as const) {
  test(`an attachment-only review send refuses ${code} after the transcript lookup`, async (t) => {
    const { getProvider } = await import("../../modules/providers/index.js");
    const { history } = getProvider("claude");
    const id = idOf(number);
    const key = keyOf(number);
    await startPr(number, ACCOUNT_A);
    await idle(number);
    await stream.stopStream(key);
    const send = async (stop: () => Promise<unknown>) => {
      const { resolvePath } = history;
      t.mock.method(
        history,
        "resolvePath",
        async (input: Parameters<typeof resolvePath>[0]) => {
          await stop();
          return resolvePath(input);
        },
        { times: 1 },
      );
      await assert.rejects(
        stream.sendStream(
          id,
          key,
          [
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: "iVBO" },
            },
          ],
          false,
          "",
        ),
        { code },
      );
      await assertReviewAccounts();
    };
    if (code === "session-busy") {
      await duringMergedStop(number, send);
    } else {
      await send(() => svc.stopReview(id, "user"));
      assert.equal(launchesOf(number).length, 1);
      assert.equal(alive(number), false);
    }
  });
}

test("chat input during worktree removal cannot launch a child", async () => {
  await startPr(66, ACCOUNT_A);
  await idle(66);
  await duringMergedStop(66, async (stop) => {
    await stop();
    await assert.rejects(svc.sendReviewInput(idOf(66), "go on", []), {
      code: "session-busy",
    });
    await assertReviewAccounts();
  });
});

test("a merged stop during a queued account change at a usage limit prevents a new child", async (t) => {
  const id = idOf(67);
  const key = keyOf(67);
  await startPr(67, ACCOUNT_A);
  await waitFor(
    () => Promise.resolve(stream.streamStatus(id, key).requests.length === 1),
    5000,
    "question open",
  );
  assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
  const [request] = stream.streamStatus(id, key).requests;
  const updates = t.mock.method(svc.reviewStreamPort, "setState", {});
  let removing = false;
  await duringMergedStop(67, async (stop, release) => {
    stopDuringMove(async () => {
      await stop();
      removing = true;
    });
    await stream.answerStream(id, key, request.id, {
      choice: "answer",
      answers: { "Review the tests too?": "Yes" },
    });
    await waitFor(() => Promise.resolve(removing), 5000, "worktree removal");
    release();
    await Promise.all(
      updates.mock.calls
        .filter(
          ({ arguments: [owner, , state] }) =>
            owner === id && state === "usage_limit_wait",
        )
        .map((call) => Promise.resolve(call.result)),
    );
    assert.equal((await svc.getReview(id)).claudeAccountId, ACCOUNT_B);
  });
});

test("a send right at the turn end with a pick queued is refused or answered, and the run never fails", async () => {
  await startPr(51);
  await waitFor(() => Promise.resolve(busy(51)), 5000, "turn runs");
  assert.equal(await svc.moveReviewAccount(idOf(51), ACCOUNT_B), "queued");
  while (busy(51)) await new Promise((r) => setImmediate(r));
  const sent = await stream.sendStream(idOf(51), keyOf(51), "one more").then(
    () => true,
    (err: { status?: number }) => {
      assert.equal(err.status, 409);
      return false;
    },
  );
  await waitFor(
    async () =>
      (await svc.getReview(idOf(51))).claudeAccountId === ACCOUNT_B &&
      !busy(51),
    5000,
    "pick applied",
  );
  if (sent) {
    await waitFor(
      () =>
        Promise.resolve(
          childGot(51, 0, "one more") || childGot(51, 1, "one more"),
        ),
      5000,
      "a child got the message",
    );
  }
  const session = await svc.getReview(idOf(51));
  assert.equal(session.pendingClaudeAccountId, undefined);
  assert.notEqual(session.runs.at(-1)?.status, "failed");
  await stopCheckedReview(idOf(51));
});

test("a queued pick that the turn end cannot apply stays in the store and the next launch applies it", async () => {
  await startPr(47);
  await waitFor(() => Promise.resolve(busy(47)), 5000, "turn runs");
  assert.equal(await svc.moveReviewAccount(idOf(47), ACCOUNT_B), "queued");
  await svc.holdReviewLocks(idOf(47), async () => {
    await waitFor(() => Promise.resolve(!busy(47)), 5000, "turn ended");
    await new Promise((r) => setTimeout(r, 200));
  });
  assert.equal(alive(47), true);
  const stored = await readReviewSession(idOf(47));
  assert.equal(stored?.pendingClaudeAccountId, ACCOUNT_B);
  assert.equal(stored?.claudeAccountId, undefined);

  await stream.stopStream(keyOf(47));
  await stream.sendStream(idOf(47), keyOf(47), "go on");
  assert.deepEqual(
    launchesOf(47).map((l) => l.accountId),
    [ACCOUNT_A, ACCOUNT_B],
  );
  const reloaded = await readReviewSession(idOf(47));
  assert.equal(reloaded?.claudeAccountId, ACCOUNT_B);
  assert.equal(reloaded?.pendingClaudeAccountId, undefined);
  await stopCheckedReview(idOf(47));
});

test("a picked account that was removed refuses the launch, and a pick of another account launches again", async () => {
  await startPr(48, ACCOUNT_D);
  await idle(48);
  assert.equal(launchesOf(48)[0]?.accountId, ACCOUNT_D);
  assert.deepEqual(await accounts.removeAccount(ACCOUNT_D), { ok: true });
  await stream.stopStream(keyOf(48));
  await assert.rejects(stream.sendStream(idOf(48), keyOf(48), "go on"), {
    code: "account-unknown",
    details: { message: accounts.REMOVED_ACCOUNT_MESSAGE },
  });
  await assertReviewAccounts();
  assert.equal(launchesOf(48).length, 1);
  await assert.rejects(svc.moveReviewAccount(idOf(48), ACCOUNT_D), {
    code: "account-unknown",
  });
  await assertReviewAccounts();
  assert.equal(await svc.moveReviewAccount(idOf(48), ACCOUNT_B), "moved");
  await stream.sendStream(idOf(48), keyOf(48), "go on");
  assert.equal(launchesOf(48)[1]?.accountId, ACCOUNT_B);
  await stopCheckedReview(idOf(48));
});

test("a move to an account that does not offer the chat model drops the model, keeps the effort and sets the note", async () => {
  const realList = modelTools.accountModelList;
  modelTools.accountModelList = (id) =>
    id === ACCOUNT_A
      ? [{ value: "model-a", label: "Model A", efforts: ["low", "high"] }]
      : id === ACCOUNT_B
        ? [{ value: "model-b", label: "Model B", efforts: ["low", "high"] }]
        : undefined;
  try {
    await startPr(49);
    await idle(49);
    await stream.stopStream(keyOf(49));
    assert.equal(
      await svc.setReviewModel(idOf(49), { model: "model-a", effort: "low" }),
      "applied",
    );
    assert.equal(await svc.moveReviewAccount(idOf(49), ACCOUNT_B), "moved");
    const session = await svc.getReview(idOf(49));
    assert.deepEqual(session.modelChoice, { model: "default", effort: "low" });
    const state = await svc.reviewModelState(idOf(49));
    assert.match(state.note ?? "", /Model A is not on /);
    assert.equal(state.model, null);
    assert.deepEqual(
      state.options.map((o) => o.value),
      ["model-b"],
    );
    await stream.sendStream(idOf(49), keyOf(49), "go on");
    assert.deepEqual(launchesOf(49)[1], {
      reviewId: idOf(49),
      accountId: ACCOUNT_B,
      resumeId: CLAUDE_SID,
      model: "default",
      effort: "low",
    });
  } finally {
    modelTools.accountModelList = realList;
    await stopCheckedReview(idOf(49));
  }
});

test("a run model the new account does not offer relaunches on the account default, and an unknown list keeps it", async () => {
  const realList = modelTools.accountModelList;
  modelTools.accountModelList = (id) =>
    id === ACCOUNT_B
      ? [{ value: "model-b", label: "Model B", efforts: ["high"] }]
      : undefined;
  try {
    await startPr(53);
    await idle(53);
    assert.equal(await svc.moveReviewAccount(idOf(53), ACCOUNT_C), "moved");
    assert.equal((await svc.getReview(idOf(53))).modelChoice, undefined);
    assert.equal((await svc.reviewModelState(idOf(53))).note, undefined);
    await stream.sendStream(idOf(53), keyOf(53), "go on");
    await idle(53);
    assert.equal(await svc.moveReviewAccount(idOf(53), ACCOUNT_B), "moved");
    const state = await svc.reviewModelState(idOf(53));
    assert.match(state.note ?? "", /is not on /);
    assert.match(state.note ?? "", /default model of the account/);
    await stream.sendStream(idOf(53), keyOf(53), "go on");
    assert.deepEqual(
      launchesOf(53).map((l) => [l.accountId, l.model, l.effort]),
      [
        [ACCOUNT_A, "claude-opus-5-5", "high"],
        [ACCOUNT_C, "claude-opus-5-5", "high"],
        [ACCOUNT_B, "default", "high"],
      ],
    );
  } finally {
    modelTools.accountModelList = realList;
    await stopCheckedReview(idOf(53));
  }
});

test("a start pick is stored before the first launch, a start with no pick keeps it, and a queued pick wins at the next start", async () => {
  await startPr(50, ACCOUNT_C);
  await idle(50);
  assert.equal((await svc.getReview(idOf(50))).claudeAccountId, ACCOUNT_C);
  await stopCheckedReview(idOf(50));
  await startPr(50);
  await idle(50);
  assert.equal((await svc.getReview(idOf(50))).claudeAccountId, ACCOUNT_C);
  await stopCheckedReview(idOf(50));

  const stopped = await readReviewSession(idOf(50));
  assert.ok(stopped);
  await writeReviewSession({ ...stopped, pendingClaudeAccountId: ACCOUNT_B });
  await startPr(50);
  await idle(50);
  const restarted = await svc.getReview(idOf(50));
  assert.equal(restarted.claudeAccountId, ACCOUNT_B);
  assert.equal(restarted.pendingClaudeAccountId, undefined);
  assert.deepEqual(
    launchesOf(50).map((l) => l.accountId),
    [ACCOUNT_C, ACCOUNT_C, ACCOUNT_B],
  );
  await stopCheckedReview(idOf(50));
  await assert.rejects(svc.moveReviewAccount(idOf(50), ACCOUNT_C), {
    code: "session-not-live",
  });
  await assertReviewAccounts();
  assert.equal((await readReviewSession(idOf(50)))?.claudeAccountId, ACCOUNT_B);
});

test("a move of a child in a usage limit wait on a capped run sends no continue prompt", async () => {
  await startPr(54);
  await idle(54);
  await waitFor(
    async () =>
      (await svc.getReview(idOf(54))).runs.at(-1)?.status === "waiting",
    5000,
    "turn end written",
  );
  const run = (await svc.getReview(idOf(54))).runs.at(-1);
  assert.ok(run);
  await writeReviewRun(idOf(54), { ...run, status: "capped" });
  assert.equal(await svc.moveReviewAccount(idOf(54), ACCOUNT_B), "moved");
  assert.equal(alive(54), false);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(launchesOf(54).length, 1);
  assert.equal(alive(54), false);
  await stopCheckedReview(idOf(54));
});

for (const [number, pin] of [
  [86, ACCOUNT_A],
  [87, undefined],
] as const) {
  test(`a header switch replaces the queued pick of a starting ${pin ? "pinned" : "unpinned"} review`, async (t) => {
    const eventCount = accountEvents.length;
    t.after(() => {
      accountEvents.length = eventCount;
    });
    const id = idOf(number);
    const key = keyOf(number);
    const sent = signal();
    const release = signal();
    const { startStream } = svc.prReviewTools;
    svc.prReviewTools.startStream = async (...args) => {
      await startStream(...args);
      sent.release();
      await release.promise;
    };
    try {
      await startPr(number, pin);
      await sent.promise;
      assert.equal((await svc.getReview(id)).state, "starting");
      assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
      assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
      const ref = { cardId: id, sessionId: key };
      const skipped = await svc.applyReviewAccountChoice("idle", ACCOUNT_C);
      assert.deepEqual(
        skipped.skipped.filter((r) => r.cardId === id),
        [{ ...ref, reason: "busy" }],
      );
      assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
      const result = await svc.applyReviewAccountChoice("all", ACCOUNT_C);
      assert.deepEqual(
        result.queued.filter((r) => r.cardId === id),
        [ref],
      );
      assert.equal(
        result.moved.some((r) => r.cardId === id),
        false,
      );
      assert.equal(
        result.skipped.some((r) => r.cardId === id),
        false,
      );
      assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_C);
    } finally {
      svc.prReviewTools.startStream = startStream;
      release.release();
    }
    await waitFor(
      async () =>
        (await svc.getReview(id)).state === "live" &&
        stream.streamStatus(id, key).requests.length === 1,
      5000,
      "first question",
    );
    const [request] = stream.streamStatus(id, key).requests;
    await stream.answerStream(id, key, request.id, {
      choice: "answer",
      answers: { "Review the tests too?": "Yes" },
    });
    await applied(number, ACCOUNT_C);
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
    assert.deepEqual(
      launchesOf(number).map((l) => l.accountId),
      [ACCOUNT_A],
    );
    await stopCheckedReview(id);
  });
}

test("a header switch finishes a queued move after startup completes under its locks", async (t) => {
  const eventCount = accountEvents.length;
  t.after(() => {
    accountEvents.length = eventCount;
  });
  const id = idOf(91);
  await holdFirstTurnEnd(91, async (finishLaunch) => {
    const reads = pauseSecondSessionRead(t, id, finishLaunch);
    try {
      const result = await svc.applyReviewAccountChoice("all", ACCOUNT_C);
      assert.deepEqual(
        result.queued.filter((r) => r.cardId === id),
        [{ cardId: id, sessionId: keyOf(91) }],
      );
    } finally {
      reads.mock.restore();
    }
  });
  await applied(91, ACCOUNT_C);
  assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  await stopCheckedReview(id);
});

test("a header switch moves idle pinned reviews, skips or queues busy ones, and leaves unpinned and stopped reviews alone", async () => {
  setActive(ACCOUNT_A);
  const refOf = (number: number) => ({
    cardId: idOf(number),
    sessionId: keyOf(number),
  });
  await startPr(55, ACCOUNT_C);
  await idle(55);
  await startPr(57);
  await idle(57);
  await startPr(58, ACCOUNT_C);
  await idle(58);
  await stopCheckedReview(idOf(58));
  await startPr(56, ACCOUNT_C);
  await waitFor(() => Promise.resolve(busy(56)), 5000, "turn runs");
  const unpinned = await readReviewSession(idOf(57));
  assert.ok(unpinned);
  await writeReviewSession({
    ...unpinned,
    pendingClaudeAccountId: ACCOUNT_C,
  });

  assert.deepEqual(await svc.applyReviewAccountChoice("none", ACCOUNT_B), {
    moved: [],
    queued: [],
    skipped: [],
  });
  assert.equal(
    (await svc.getReview(idOf(57))).pendingClaudeAccountId,
    undefined,
  );
  assert.equal((await svc.getReview(idOf(55))).claudeAccountId, ACCOUNT_C);
  assert.equal(alive(55), true);

  assert.deepEqual(await svc.applyReviewAccountChoice("idle", ACCOUNT_B), {
    moved: [refOf(55)],
    queued: [],
    skipped: [{ ...refOf(56), reason: "busy" }],
  });
  assert.equal((await svc.getReview(idOf(55))).claudeAccountId, ACCOUNT_B);
  assert.equal(alive(55), false);
  const busyReview = await svc.getReview(idOf(56));
  assert.equal(busyReview.claudeAccountId, ACCOUNT_C);
  assert.equal(busyReview.pendingClaudeAccountId, undefined);
  assert.equal(alive(56), true);
  assert.equal((await svc.getReview(idOf(57))).claudeAccountId, undefined);
  assert.equal(alive(57), true);
  assert.equal((await svc.getReview(idOf(58))).claudeAccountId, ACCOUNT_C);

  assert.deepEqual(await svc.applyReviewAccountChoice("all", ACCOUNT_A), {
    moved: [refOf(55)],
    queued: [refOf(56)],
    skipped: [],
  });
  assert.equal((await svc.getReview(idOf(55))).claudeAccountId, ACCOUNT_A);
  assert.equal(
    (await svc.getReview(idOf(56))).pendingClaudeAccountId,
    ACCOUNT_A,
  );
  assert.equal((await svc.getReview(idOf(58))).claudeAccountId, ACCOUNT_C);
  await waitFor(
    async () =>
      (await svc.getReview(idOf(56))).claudeAccountId === ACCOUNT_A &&
      !alive(56),
    8000,
    "queued switch applied at the turn end",
  );
  assert.equal(accountEvents.length, 2);
  assert.ok(
    accountEvents.every((e) => e.type === "account_moved" && !e.cardId),
  );
  for (const number of [55, 56, 57]) await stopCheckedReview(idOf(number));
});

test("a header switch skips a pinned review whose locks are held, without a wait", async () => {
  await startPr(59, ACCOUNT_C);
  await idle(59);
  await svc.holdReviewLocks(idOf(59), async () => {
    assert.deepEqual(await svc.applyReviewAccountChoice("idle", ACCOUNT_B), {
      moved: [],
      queued: [],
      skipped: [{ cardId: idOf(59), sessionId: keyOf(59), reason: "busy" }],
    });
  });
  assert.equal((await svc.getReview(idOf(59))).claudeAccountId, ACCOUNT_C);
  assert.equal(alive(59), true);
  await stopCheckedReview(idOf(59));
});

test("a project command in the review worktree is not listed and is refused", async () => {
  await startPr(60);
  await idle(60);
  const worktree = (await svc.getReview(idOf(60))).worktreePath;
  const commands = path.join(worktree, ".claude", "commands");
  fs.mkdirSync(commands, { recursive: true });
  fs.writeFileSync(path.join(commands, "from-the-pull-request.md"), "Run it");
  const names = (await svc.reviewCommandList(idOf(60))).commands.map(
    (c) => c.name,
  );
  assert.ok(names.includes("clear"));
  assert.ok(!names.includes("from-the-pull-request"));
  await assert.rejects(
    svc.sendReviewInput(idOf(60), "/from-the-pull-request", []),
    { code: "command-unsupported" },
  );
  await assertReviewAccounts();
  assert.equal(childGot(60, 0, "from-the-pull-request"), false);
  await stopCheckedReview(idOf(60));
});

test("a clear stores the new conversation id, and the next start resumes it", async () => {
  await startPr(61);
  await idle(61);
  await svc.sendReviewInput(idOf(61), "/clear", []);
  await waitFor(
    async () => (await svc.getReview(idOf(61))).claudeSessionId === CLEARED_SID,
    5000,
    "the new conversation id",
  );
  await idle(61);
  await stream.stopStream(keyOf(61));
  assert.equal(alive(61), false);
  await svc.sendReviewInput(idOf(61), "after", []);
  assert.equal(launchesOf(61).at(-1)?.resumeId, CLEARED_SID);
  await stopCheckedReview(idOf(61));
});

test("a clear while a question or a permission request is open is refused and never reaches the child", async () => {
  for (const number of [62, 63]) {
    await startPr(number);
    await waitFor(
      () =>
        Promise.resolve(
          stream.streamStatus(idOf(number), keyOf(number)).requests.length ===
            1,
        ),
      5000,
      "request open",
    );
    await assert.rejects(svc.sendReviewInput(idOf(number), "/clear", []), {
      code: "session-state-refused",
    });
    await assertReviewAccounts();
    assert.equal(childGot(number, 0, "/clear"), false);
    await stopCheckedReview(idOf(number));
  }
});

for (const [number, write] of [
  [107, "run"],
  [108, "session"],
] as const) {
  test(`a failed ${write} write on restart cannot revive the stopped launch`, async (t) => {
    const id = idOf(number);
    MOVE_SCENARIOS[number] = [{}];
    const captured = signal();
    const release = signal();
    let finished: Promise<void> | undefined;
    const { launch, launchReview } = svc.prReviewTools;
    svc.prReviewTools.launchReview = (...args) => {
      finished = launchReview(...args);
      return finished;
    };
    svc.prReviewTools.launch = async (input) => {
      const prepared = await launch(input);
      captured.release();
      await release.promise;
      return prepared;
    };
    try {
      await startPr(number, ACCOUNT_A);
      await captured.promise;
      const stopped = await svc.stopReview(id, "user");
      const failure = new Error(`Cannot save ${write}`);
      const { mkdir } = fs.promises;
      const dirs = t.mock.method(
        fs.promises,
        "mkdir",
        (...args: Parameters<typeof mkdir>) => {
          if (
            args[0] ===
            (write === "run" ? insideReviews(id, "runs") : insideReviews(id))
          )
            return Promise.reject(failure);
          return mkdir(...args);
        },
      );
      try {
        await assert.rejects(startPr(number, ACCOUNT_B), failure);
      } finally {
        dirs.mock.restore();
      }
      release.release();
      await finished;
      if (write === "session") {
        const stored = await readReviewSession(id);
        assert.deepEqual(
          stored?.runs.map((run) => run.id),
          stopped.runs.map((run) => run.id),
        );
      }
      await assertReviewAccounts();
      assert.equal(alive(number), false);
      if (write === "run") {
        assert.equal((await svc.getReview(id)).state, "stopped");
        await assert.rejects(svc.runAgain(id), { code: "session-not-live" });
        await startPr(number, ACCOUNT_B);
        await finished;
        assert.equal(stream.streamAccountId(keyOf(number)), ACCOUNT_B);
        await assertReviewAccounts();
      }
    } finally {
      release.release();
      await finished;
      svc.prReviewTools.launch = launch;
      svc.prReviewTools.launchReview = launchReview;
      await svc.stopReview(id, "user");
    }
  });
}

for (const [number, action, survives] of [
  [109, "rerun", true],
  [115, "rerun", false],
  [116, "Stop", true],
] as const) {
  test(`${action} ${survives ? "refuses a surviving tmux child" : "succeeds after tmux exits"}`, async (t) => {
    MOVE_SCENARIOS[number] = [{}];
    const session = await idleReviewOnA(number, true);
    const { id, tmuxSession } = session;
    assert.ok(tmuxSession);
    const kill = t.mock.method(doneStopTools, "kill", async () => {});
    const has = t.mock.method(doneStopTools, "has", (name: string) =>
      Promise.resolve(survives && name === tmuxSession),
    );
    try {
      const result =
        action === "Stop"
          ? svc.stopReview(id, "user")
          : svc.runAgain(id, { accountId: ACCOUNT_B });
      if (survives) {
        await assert.rejects(result, {
          code: "tmux-still-running",
          details: {
            message: `The tmux session ${tmuxSession} is still running. Stop it in tmux and try again.`,
          },
        });
        assert.deepEqual(await readReviewSession(id), session);
        assert.equal(alive(number), false);
      } else {
        await result;
        const stored = await readReviewSession(id);
        assert.equal(stored?.claudeAccountId, ACCOUNT_B);
        assert.equal(stored?.tmuxSession, undefined);
        assert.equal(stream.streamAccountId(keyOf(number)), ACCOUNT_B);
      }
      assert.deepEqual(
        kill.mock.calls.map((call) => call.arguments[0]),
        [tmuxSession],
      );
    } finally {
      has.mock.restore();
      await stopCheckedReview(id);
    }
  });
}

test("a refused Stop keeps the running tmux review and its findings watch", async (t) => {
  const number = 117;
  MOVE_SCENARIOS[number] = [{}];
  const close = t.mock.fn();
  const watch = t.mock.method(fs, "watch", () => ({ close }));
  syncBuiltinESMExports();
  t.after(() => {
    watch.mock.restore();
    syncBuiltinESMExports();
  });
  const { id, tmuxSession, runs } = await idleReviewOnA(number, true);
  const run = runs.at(-1)!;
  await writeReviewRun(id, { ...run, status: "running" });
  const before = await readReviewSession(id);
  const has = t.mock.method(doneStopTools, "has", (name: string) =>
    Promise.resolve(name === tmuxSession),
  );
  const kill = t.mock.method(doneStopTools, "kill", {});
  const terminal = t.mock.method(svc.prReviewTools, "killTtyd", () => {});
  const terminate = t.mock.method(doneStopTools, "terminate", async () => {});
  try {
    await assert.rejects(svc.stopReview(id, "user"), {
      code: "tmux-still-running",
    });
    assert.deepEqual(await readReviewSession(id), before);
    assert.equal(watch.mock.callCount(), 1);
    assert.equal(close.mock.callCount(), 0);
    assert.deepEqual(kill.mock.calls[0].arguments, [
      tmuxSession,
      { keepTtyd: true },
    ]);
    assert.equal(terminal.mock.callCount(), 0);
    assert.equal(terminate.mock.callCount(), 0);
  } finally {
    has.mock.restore();
    await stopCheckedReview(id);
  }
  assert.equal(close.mock.callCount(), 1);
});

for (const [number, choice, target, pinned] of [
  [112, "none", ACCOUNT_C, true],
  [113, "idle", ACCOUNT_A, true],
  [118, "none", ACCOUNT_C, false],
] as const) {
  test(`${choice} keeps a starting ${pinned ? "pinned" : "unpinned"} review's queued pick`, async () => {
    MOVE_SCENARIOS[number] = [{}];
    const id = idOf(number);
    try {
      await holdFirstTurnEnd(number, async (finishLaunch) => {
        try {
          if (!pinned) {
            await writeReviewSession({
              ...(await svc.getReview(id)),
              claudeAccountId: undefined,
            });
          }
          assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
          const result = await svc.applyReviewAccountChoice(choice, target);
          assert.equal(
            [...result.moved, ...result.queued, ...result.skipped].some(
              (r) => r.cardId === id,
            ),
            false,
          );
          assert.equal(
            (await svc.getReview(id)).pendingClaudeAccountId,
            ACCOUNT_B,
          );
        } finally {
          await finishLaunch();
        }
      });
      assert.equal((await svc.getReview(id)).claudeAccountId, ACCOUNT_B);
    } finally {
      await stopCheckedReview(id);
    }
  });
}

test("none keeps a live pinned review's queued pick", async () => {
  const number = 119;
  MOVE_SCENARIOS[number] = [{}];
  const session = await idleReviewOnA(number, false);
  try {
    await writeReviewSession({ ...session, pendingClaudeAccountId: ACCOUNT_B });
    await svc.applyReviewAccountChoice("none", ACCOUNT_C);
    const stored = await svc.getReview(session.id);
    assert.equal(stored.claudeAccountId, ACCOUNT_A);
    assert.equal(stored.pendingClaudeAccountId, ACCOUNT_B);
  } finally {
    await stopCheckedReview(session.id);
  }
});

test("a header switch skips a locked pick without cancelling it", async (t) => {
  const number = 110;
  MOVE_SCENARIOS[number] = [{}];
  const id = idOf(number);
  try {
    await holdFirstTurnEnd(number, async (finishLaunch) => {
      await svc.moveReviewAccount(id, ACCOUNT_B);
      const stopping = signal();
      const release = signal();
      const { stopStream } = svc.prReviewTools;
      const stop = t.mock.method(
        svc.prReviewTools,
        "stopStream",
        async (...args: Parameters<typeof stopStream>) => {
          if (args[0] === keyOf(number)) {
            stopping.release();
            await release.promise;
          }
          return stopStream(...args);
        },
      );
      const applying = finishLaunch();
      let pending: string | undefined;
      try {
        await stopping.promise;
        const result = await svc.applyReviewAccountChoice("all", ACCOUNT_C);
        assert.equal(
          result.skipped.find((r) => r.cardId === id)?.reason,
          "busy",
        );
        pending = (await readReviewSession(id))?.pendingClaudeAccountId;
      } finally {
        release.release();
        await applying;
        stop.mock.restore();
      }
      const applied = (await readReviewSession(id))?.claudeAccountId;
      assert.deepEqual(
        { pending, applied },
        { pending: ACCOUNT_B, applied: ACCOUNT_B },
      );
    });
  } finally {
    await stopCheckedReview(id);
  }
});

test("all applies a pick after a clean turn ends under the header locks during restart", async (t) => {
  const number = 111;
  MOVE_SCENARIOS[number] = [{}, {}];
  const { id } = await idleReviewOnA(number, false);
  const listed = signal();
  const restart = signal();
  const locked = signal();
  const finishRead = signal();
  const { readFile } = fs.promises;
  let phase: "list" | "restart" | "switch" | "launch" = "list";
  t.mock.method(
    fs.promises,
    "readFile",
    async (...args: Parameters<typeof readFile>) => {
      const data = await readFile(...args);
      if (args[0] !== insideReviews(id, "session.json")) return data;
      if (phase === "list") {
        phase = "restart";
        listed.release();
        await restart.promise;
      } else if (phase === "switch") {
        phase = "launch";
        locked.release();
        await finishRead.promise;
      }
      return data;
    },
  );
  const header = svc.applyReviewAccountChoice("all", ACCOUNT_B);
  try {
    await listed.promise;
    await svc.stopReview(id, "user");
    await holdFirstTurnEnd(
      number,
      async (finishLaunch) => {
        await finishLaunch();
        finishRead.release();
      },
      async () => {
        phase = "switch";
        restart.release();
        await locked.promise;
      },
    );
    const result = await header;
    assert.ok([...result.queued, ...result.moved].some((r) => r.cardId === id));
    assert.equal(busy(number), false);
    const stored = await readReviewSession(id);
    assert.deepEqual(
      [
        alive(number),
        stream.streamAccountId(keyOf(number)),
        stored?.claudeAccountId,
        stored?.pendingClaudeAccountId,
      ],
      [false, undefined, ACCOUNT_B, undefined],
    );
  } finally {
    restart.release();
    finishRead.release();
    await header.finally(() => stopCheckedReview(id));
  }
});

test("starting refuses model, effort and send with session-busy", async () => {
  const number = 114;
  MOVE_SCENARIOS[number] = [{}];
  const id = idOf(number);
  try {
    await holdFirstTurnEnd(number, async (finishLaunch) => {
      try {
        const { options } = await svc.reviewModelState(id);
        const model = options[0].value;
        const refusal = {
          code: "session-busy",
          details: {
            message: "The review is starting. Try again in a moment.",
          },
        };
        await assert.rejects(svc.setReviewModel(id, { model }), refusal);
        await assert.rejects(
          svc.setReviewModel(id, { effort: "low" }),
          refusal,
        );
        await assert.rejects(
          svc.sendReviewInput(id, "check again", []),
          refusal,
        );
      } finally {
        await finishLaunch();
      }
    });
  } finally {
    await stopCheckedReview(id);
  }
});

for (const [number, action] of [
  [120, "rerun"],
  [121, "Stop"],
] as const) {
  test(`tmux check failure refuses ${action} until absence is confirmed`, async () => {
    MOVE_SCENARIOS[number] = [{}];
    const session = await idleReviewOnA(number, true);
    const { id, tmuxSession } = session;
    assert.ok(tmuxSession);
    const attempt = () =>
      action === "Stop"
        ? svc.stopReview(id, "user")
        : svc.runAgain(id, { accountId: ACCOUNT_B });
    try {
      if (action === "Stop") guard.missingTmux();
      else
        guard.answerTmux("error connecting to /tmp/tmux (Permission denied)");
      assert.equal(await doneStopTools.has(tmuxSession), false);
      await assert.rejects(attempt(), {
        code: "tmux-check-failed",
        details: {
          message: `Could not check the tmux session ${tmuxSession}. Check that tmux works, stop the session if it is still running, and try again.`,
        },
      });
      assert.deepEqual(await readReviewSession(id), session);
      assert.equal(alive(number), false);
      const absent =
        action === "Stop"
          ? "no server running on /tmp/tmux"
          : `can't find session: =${tmuxSession}`;
      guard.answerTmux(absent);
      await attempt();
      if (action === "Stop") {
        assert.equal((await svc.getReview(id)).state, "stopped");
      } else {
        assert.equal(stream.streamAccountId(keyOf(number)), ACCOUNT_B);
      }
    } finally {
      guard.answerTmux();
      await stopCheckedReview(id);
    }
  });
}

test("a superseded launch stops a child that starts and then fails after Stop", async (t) => {
  const number = 122;
  MOVE_SCENARIOS[number] = [{}];
  const id = idOf(number);
  const held = signal();
  const release = signal();
  const { launchReview, startStream } = svc.prReviewTools;
  let finished: Promise<void> | undefined;
  let started = false;
  t.mock.method(
    svc.prReviewTools,
    "launchReview",
    (...args: Parameters<typeof launchReview>) => {
      finished = launchReview(...args);
      return finished;
    },
  );
  t.mock.method(
    svc.prReviewTools,
    "startStream",
    async (...args: Parameters<typeof startStream>) => {
      held.release();
      await release.promise;
      await startStream(...args);
      started = alive(number);
      throw new Error("Launch failed after startup");
    },
  );
  try {
    await startPr(number, ACCOUNT_A);
    await held.promise;
    await svc.stopReview(id, "user");
    release.release();
    await finished;
    assert.equal(started, true);
    assert.equal(alive(number), false);
    assert.equal((await svc.getReview(id)).state, "stopped");
  } finally {
    release.release();
    await finished;
    await stopCheckedReview(id);
  }
});

test("none keeps a locked unpinned review's pick without listing it as skipped", async () => {
  const number = 123;
  MOVE_SCENARIOS[number] = [{}];
  const session = await idleReviewOnA(number, false);
  const { id } = session;
  try {
    await writeReviewSession({
      ...session,
      claudeAccountId: undefined,
      pendingClaudeAccountId: ACCOUNT_B,
    });
    await svc.holdReviewLocks(id, async () => {
      const result = await svc.applyReviewAccountChoice("none", ACCOUNT_C);
      assert.equal((await svc.getReview(id)).pendingClaudeAccountId, ACCOUNT_B);
      assert.deepEqual(result, { moved: [], queued: [], skipped: [] });
    });
    await svc.applyReviewAccountChoice("none", ACCOUNT_C);
    assert.equal((await svc.getReview(id)).pendingClaudeAccountId, undefined);
  } finally {
    await stopCheckedReview(id);
  }
});

test("idle skips a busy pinned review without clearing its queued pick", async (t) => {
  const number = 124;
  const id = idOf(number);
  MOVE_SCENARIOS[number] = [
    { turns: [[QUESTION, { type: "result", cost: 0.1 }]] },
  ];
  const finished = signal();
  const waiting = signal();
  const setState = svc.reviewStreamPort.setState.bind(svc.reviewStreamPort);
  t.mock.method(
    svc.reviewStreamPort,
    "setState",
    async (...args: Parameters<typeof setState>) => {
      await setState(...args);
      if (args[0] === id && args[2] === "needs_input") waiting.release();
    },
  );
  const { launchReview } = svc.prReviewTools;
  t.mock.method(
    svc.prReviewTools,
    "launchReview",
    (...args: Parameters<typeof launchReview>) =>
      launchReview(...args).finally(finished.release),
  );
  try {
    await startPr(number, ACCOUNT_A);
    await Promise.all([finished.promise, waiting.promise]);
    assert.equal(busy(number), true);
    assert.equal(await svc.moveReviewAccount(id, ACCOUNT_B), "queued");
    const before = await svc.getReview(id);
    assert.equal(before.pendingClaudeAccountId, ACCOUNT_B);
    const result = await svc.applyReviewAccountChoice("idle", ACCOUNT_C);
    assert.equal(result.skipped.find((r) => r.cardId === id)?.reason, "busy");
    assert.deepEqual(await readReviewSession(id), before);
    assert.equal(stream.streamAccountId(keyOf(number)), ACCOUNT_A);
  } finally {
    await stopCheckedReview(id);
  }
});

test(
  "the review guard refuses and records signals and tmux stub bypasses",
  guard.selfCheck,
);

for (const [number, failedWrite, title] of [
  [
    411,
    "run",
    "a failed Stop run write keeps the spend cap on a pending launch",
  ],
  [
    412,
    "session",
    "a failed Stop session write keeps the spend cap on a pending launch",
  ],
  [
    413,
    undefined,
    "a successful Stop prevents a pending launch from starting a child",
  ],
] as const) {
  test(title, async (t) => {
    const id = idOf(number);
    const key = keyOf(number);
    const preparing = signal();
    const release = signal();
    const { launch } = svc.prReviewTools;
    const reviews = t.mock.method(svc.prReviewTools, "launchReview", {});
    const interrupts = t.mock.method(svc.prReviewTools, "interruptStream", () =>
      Promise.resolve(true),
    );
    MOVE_SCENARIOS[number] = [{ turns: [[{ type: "wait" }]] }];
    const prepared = t.mock.method(
      svc.prReviewTools,
      "launch",
      async (input: Parameters<typeof launch>[0]) => {
        preparing.release();
        await release.promise;
        return launch(input);
      },
    );
    const session = await startPr(number, ACCOUNT_A);
    const pending = reviews.mock.calls[0].result;
    try {
      await preparing.promise;
      assert.equal(prepared.mock.calls[0].arguments[0].budgetUsd, 5);
      const run = session.runs.at(-1)!;
      const directory =
        failedWrite === "run"
          ? insideReviews(id, "runs", run.id)
          : insideReviews(id);
      const failure = new Error("Cannot save Stop");
      const { mkdir } = fs.promises;
      const dirs = t.mock.method(
        fs.promises,
        "mkdir",
        (...args: Parameters<typeof mkdir>) => {
          if (failedWrite && args[0] === directory)
            return Promise.reject(failure);
          return mkdir(...args);
        },
      );
      try {
        const stop = svc.stopReview(id, "user");
        if (failedWrite) await assert.rejects(stop, failure);
        else await stop;
      } finally {
        dirs.mock.restore();
        release.release();
      }
      await pending;
      const stored = await readReviewSession(id);
      assert.ok(stored);
      if (!failedWrite || stored.state === "stopped") {
        assert.equal(stored.state, "stopped");
        assert.equal(alive(number), false);
        if (failedWrite !== "run")
          assert.equal(stored.runs.at(-1)?.status, "stopped");
        return;
      }
      assert.equal(stored.state, "live");
      assert.equal(alive(number), true);
      svc.reviewStreamPort.usage!(id, key, {
        type: "usage",
        seq: 1,
        at: "2026-12-01T00:00:00.000Z",
        sessionId: CLAUDE_SID,
        from: "message",
        messageId: "over-cap",
        model: run.model,
        usage: { output_tokens: 1_000_000 },
      });
      assert.deepEqual(
        {
          status: stored.runs.at(-1)?.status,
          interrupts: interrupts.mock.callCount(),
        },
        { status: "running", interrupts: 1 },
        "A live review must stay running and interrupt its child over the spend cap",
      );
    } finally {
      release.release();
      await pending;
      await stopCheckedReview(id);
      delete MOVE_SCENARIOS[number];
    }
  });
}

for (const [number, childAlive, title] of [
  [
    416,
    false,
    "a tick retries the run write after Stop saves only the session",
  ],
  [
    417,
    true,
    "a tick leaves a stopped review's run open while its child lives",
  ],
] as const) {
  test(title, async (t) => {
    t.mock.method(svc.prReviewTools, "launchReview", () => Promise.resolve());
    const { id, runs } = await startPr(number, ACCOUNT_A);
    const run = runs.at(-1)!;
    const directory = insideReviews(id, "runs", run.id);
    const failure = new Error("Cannot save stopped run");
    const { mkdir } = fs.promises;
    const dirs = t.mock.method(
      fs.promises,
      "mkdir",
      (...args: Parameters<typeof mkdir>) =>
        args[0] === directory ? Promise.reject(failure) : mkdir(...args),
    );
    try {
      await assert.rejects(svc.stopReview(id, "user"), failure);
    } finally {
      dirs.mock.restore();
    }
    try {
      const before = await svc.getReview(id);
      assert.equal(before.state, "stopped");
      assert.equal(before.runs.at(-1)?.status, "starting");
      const { streamAlive } = svc.prReviewTools;
      const child = t.mock.method(
        svc.prReviewTools,
        "streamAlive",
        (key: string) =>
          key === keyOf(number) ? childAlive : streamAlive(key),
      );
      try {
        await svc.prReviewTick(false);
      } finally {
        child.mock.restore();
      }
      const after = await svc.getReview(id);
      assert.equal(
        after.runs.at(-1)?.status,
        childAlive ? "starting" : "stopped",
      );
    } finally {
      await stopCheckedReview(id);
    }
  });
}

for (const [number, fail] of [
  [414, true],
  [415, false],
] as const) {
  test(`chat after a ${fail ? "failed" : "successful"} Stop session write cannot start a child without the live cap`, async (t) => {
    MOVE_SCENARIOS[number] = [
      { turns: [[{ type: "result", cost: 1 }]] },
      { startCost: 1, turns: [[{ type: "wait" }]] },
    ];
    const { id } = await idleReviewOnA(number, false);
    const key = keyOf(number);
    const failure = new Error("Cannot save stopped session");
    const { mkdir } = fs.promises;
    const dirs = t.mock.method(
      fs.promises,
      "mkdir",
      (...args: Parameters<typeof mkdir>) => {
        if (fail && args[0] === insideReviews(id))
          return Promise.reject(failure);
        return mkdir(...args);
      },
    );
    try {
      const stop = svc.stopReview(id, "user");
      if (fail) await assert.rejects(stop, failure);
      else await stop;
      dirs.mock.restore();
      assert.equal(alive(number), false);
      const prepared = t.mock.method(svc.prReviewTools, "launch", {});
      const interrupts = t.mock.method(
        svc.prReviewTools,
        "interruptStream",
        () => Promise.resolve(true),
      );
      const stopped = (await readReviewSession(id))?.state === "stopped";
      const send = svc.sendReviewInput(id, "Check the tests again", []);
      if (!fail || stopped) {
        await assert.rejects(send, { code: "unknown-session" });
        assert.equal(alive(number), false);
        return;
      }
      await send;
      assert.equal(alive(number), true);
      assert.equal(prepared.mock.calls[0].arguments[0].budgetUsd, 4);
      svc.reviewStreamPort.usage!(id, key, {
        type: "usage",
        seq: 1,
        at: "2026-12-01T00:00:00.000Z",
        sessionId: CLAUDE_SID,
        from: "message",
        messageId: "over-cap",
        model: "claude-opus-5-5",
        usage: { output_tokens: 1_000_000 },
      });
      assert.equal(
        interrupts.mock.callCount(),
        1,
        "A chat child must receive the live spend-cap interrupt",
      );
    } finally {
      dirs.mock.restore();
      await stopCheckedReview(id);
      delete MOVE_SCENARIOS[number];
    }
  });
}

/** See docs/adr/review-budget.md. */
function capChild(
  t: TestContext,
  number: number,
  turns: object[][] = [],
  options: { tmux?: boolean; forwardInterrupt?: boolean } = {},
) {
  const id = idOf(number);
  const key = keyOf(number);
  const wait = [{ type: "wait" }];
  MOVE_SCENARIOS[number] = [
    { turns: [[{ type: "result", cost: 0 }], ...turns, wait] },
    { turns: [wait] },
  ];
  const interrupts = t.mock.method(
    svc.prReviewTools,
    "interruptStream",
    options.forwardInterrupt
      ? stream.interruptStream
      : () => Promise.resolve(true),
  );
  t.after(async () => {
    delete MOVE_SCENARIOS[number];
    await stopCheckedReview(id);
  });
  function usage(tokens: number) {
    assert.equal(interrupts.mock.callCount(), 0, "Keep working below the cap");
    assert.equal(stream.streamStatus(id, key).turn, "running");
    svc.reviewStreamPort.usage!(id, key, {
      type: "usage",
      seq: 1,
      at: "2026-12-01T00:00:00.000Z",
      sessionId: CLAUDE_SID,
      from: "message",
      messageId: "answer",
      model: "claude-opus-5-5",
      usage: { output_tokens: tokens },
    });
  }
  return {
    id,
    key,
    usage,
    resetInterrupts: () => interrupts.mock.resetCalls(),
    start: () => idleReviewOnA(number, options.tmux ?? false),
    chat: () => svc.sendReviewInput(id, "Check the tests again", []),
    check(tokens = 200_000) {
      usage(tokens);
      assert.deepEqual(
        interrupts.mock.calls.map((call) => call.arguments),
        [[id, key, stream.CAP_REASON]],
        "Interrupt this child at the review cap",
      );
    },
  };
}

for (const status of ["running", "done"] as const) {
  test(`findings say ${status} during the next turn and the live cap still interrupts`, async (t) => {
    const child = capChild(t, status === "done" ? 421 : 420, [
      [{ type: "result", cost: 0 }],
    ]);
    const { id, runs } = await child.start();
    svc.stopRunWatch(id);
    const run = runs.at(-1)!;
    const idleEntered = signal();
    const resume = signal();
    const finished = signal();
    const port = svc.reviewStreamPort;
    const setState = port.setState.bind(port);
    const states = t.mock.method(
      port,
      "setState",
      async (...args: Parameters<typeof setState>) => {
        if (args[0] !== id || args[2] !== "idle") return setState(...args);
        idleEntered.release();
        await resume.promise;
        return setState(...args).finally(finished.release);
      },
    );
    try {
      await child.chat();
      await idleEntered.promise;
      await child.chat();
      await port.setContextMax(id, child.key, 200_000);
      writeFindings(run.findingsPath, status);
      resume.release();
      await finished.promise;
      const stored = (await svc.getReview(id)).runs.at(-1)!;
      assert.equal(stored.findings[0]?.id, "f1");
      assert.equal(stored.status, status);
      child.check();
    } finally {
      resume.release();
      states.mock.restore();
    }
  });
}

const capFinding = {
  id: "f1",
  file: "a.ts",
  line: 1,
  severity: "nit",
  comment: "c",
  reason: "r",
} as const;
for (const action of ["chat", "Recheck"] as const) {
  for (const [index, status] of (
    ["waiting", "done", "failed", "stopped"] as const
  ).entries()) {
    test(`${action} on a ${status} run interrupts at the remaining cap`, async (t) => {
      const number = (action === "chat" ? 430 : 440) + index;
      const child = capChild(t, number);
      const { id, runs } = await child.start();
      await stream.stopStream(child.key);
      const run = runs.at(-1)!;
      await writeReviewRun(id, {
        ...run,
        status,
        findings: [capFinding],
        costUsd: 2,
        costAtStartUsd: -2,
      });
      const launches = t.mock.method(svc.prReviewTools, "launch", {});
      if (action === "chat") await child.chat();
      else await svc.recheckFinding(id, run.id, capFinding.id);
      assert.equal(launches.mock.calls[0].arguments[0].budgetUsd, 3);
      child.usage(119_999);
      assert.equal(
        svc.withTurnCost(await svc.getReview(id)).turnCostUsd,
        2.999975,
      );
      child.check(120_000);
    });
  }
}

for (const action of ["runAgain", "reReview"] as const) {
  for (const [index, outcome] of [
    "succeeds",
    "fails",
    "fails before relaunch",
  ].entries()) {
    const fail = index !== 0;
    const relaunch = index === 2;
    test(`chat after ${action} setup ${outcome} keeps the live cap`, async (t) => {
      const number = (action === "runAgain" ? 450 : 453) + index;
      const child = capChild(t, number);
      const { id } = await child.start();
      const tools = svc.prReviewTools;
      const launches = t.mock.method(tools, "launch", {});
      t.mock.method(tools, "reviewThreads", () =>
        Promise.resolve({
          threads: [
            {
              id: "PRRT_open",
              isResolved: false,
              isOutdated: false,
              path: "src/a.ts",
              line: 2,
              originalLine: 2,
              comments: [
                {
                  id: 1,
                  reviewId: null,
                  originalCommit: "b".repeat(40),
                  author: "yash",
                  isBot: false,
                  body: "Check this line",
                  createdAt: "2026-01-05T10:00:00Z",
                  inReplyTo: null,
                },
              ],
            },
          ],
          truncated: false,
        }),
      );
      t.mock.method(tools, "revList", () => Promise.resolve([SHA]));
      t.mock.method(tools, "commitExists", () => Promise.resolve(true));
      t.mock.method(tools, "isAncestor", () => Promise.resolve(true));
      const failure = new Error("Cannot prepare context");
      const context = () =>
        fail ? Promise.reject(failure) : Promise.resolve([]);
      t.mock.method(tools, "reviewComments", context);
      t.mock.method(tools, "changedFiles", context);
      if (fail) {
        await assert.rejects(svc[action](id), failure);
        assert.equal((await svc.getReview(id)).runs.at(-1)?.status, "failed");
        assert.equal(alive(number), true);
        assert.equal(launches.mock.callCount(), 0);
        if (relaunch) await stream.stopStream(child.key);
      } else {
        const ended = signal();
        const port = svc.reviewStreamPort;
        const state = port.setState.bind(port);
        t.mock.method(
          port,
          "setState",
          async (...args: Parameters<typeof state>) => {
            await state(...args);
            if (args[0] === id && args[2] === "idle") ended.release();
          },
        );
        MOVE_SCENARIOS[number][1] = {
          turns: [[{ type: "result", cost: 0 }], [{ type: "wait" }]],
        };
        await svc[action](id);
        await ended.promise;
        assert.equal(launchesOf(number).length, 2);
      }
      await child.chat();
      assert.deepEqual(
        launches.mock.calls.map((call) => call.arguments[0].budgetUsd),
        fail && !relaunch ? [] : [5],
      );
      child.check();
    });
  }
}

function failCapWrite(t: TestContext, directory: string, nth: number) {
  const failure = new Error("Cannot save review cost or cap");
  const { mkdir } = fs.promises;
  let writes = 0;
  const dirs = t.mock.method(
    fs.promises,
    "mkdir",
    (...args: Parameters<typeof mkdir>) => {
      if (args[0] === directory && ++writes === nth)
        return Promise.reject(failure);
      return mkdir(...args);
    },
  );
  return { failure, restore: () => dirs.mock.restore() };
}

for (const [number, record, fail] of [
  [460, "cap", false],
  [461, "cap", true],
  [462, "session cost", false],
  [463, "session cost", true],
  [464, "run cost", false],
  [465, "run cost", true],
  [466, "with usage", false],
  [467, "without usage", false],
] as const) {
  const pending = record === "with usage" || record === "without usage";
  const condition = pending
    ? record
    : `with a ${fail ? "failed" : "successful"} ${record} write`;
  test(`a queued turn stays under the cap ${condition}`, async (t) => {
    const child = capChild(t, number, [
      [
        { type: "ask", tool: "Bash", input: { command: "ls" } },
        { type: "result", cost: record === "cap" ? 5 : 2 },
      ],
      [{ type: "wait", interruptCost: 1 }],
    ]);
    const { id, runs } = await child.start();
    const port = svc.reviewStreamPort;
    const { key } = child;
    const request = signal();
    const queuedIdle = signal();
    const state = port.setState.bind(port);
    t.mock.method(
      port,
      "setState",
      async (...args: Parameters<typeof state>) => {
        await state(...args);
        if (args[0] === id && args[2] === "permission_prompt")
          request.release();
        if (args[0] === id && args[2] === "idle") queuedIdle.release();
      },
    );
    await child.chat();
    await request.promise;
    if (record !== "without usage") child.usage(1);
    assert.equal(
      await stream.sendStream(id, key, "also check the docs"),
      "queued",
    );
    const entered = signal();
    const release = signal();
    const charge = port.addCost.bind(port);
    const charges = t.mock.method(
      port,
      "addCost",
      async (...args: Parameters<typeof charge>) => {
        entered.release();
        await release.promise;
        return charge(...args);
      },
    );
    const [question] = stream.streamStatus(id, key).requests;
    await stream.answerStream(id, key, question.id, { choice: "allow_once" });
    await entered.promise;
    await port.setContextMax(id, key, 200_000);
    assert.equal(stream.streamStatus(id, key).queued, 0);
    if (record === "cap") {
      assert.equal(stream.streamStatus(id, key).turn, "idle");
      await queuedIdle.promise;
    }
    const directory =
      record === "session cost"
        ? insideReviews(id)
        : insideReviews(id, "runs", runs.at(-1)!.id);
    const write = failCapWrite(
      t,
      directory,
      fail ? (record === "cap" ? 2 : 1) : 0,
    );
    const result = charges.mock.calls[0].result!;
    const { mkdir } = fs.promises;
    const saving = signal();
    const proceed = signal();
    const hold =
      pending &&
      t.mock.method(
        fs.promises,
        "mkdir",
        async (...args: Parameters<typeof mkdir>) => {
          if (args[0] === insideReviews(id)) {
            saving.release();
            await proceed.promise;
          }
          return mkdir(...args);
        },
      );
    try {
      release.release();
      if (pending) {
        await saving.promise;
        child.check(120_000);
        proceed.release();
        await result;
        return;
      }
      if (fail) await assert.rejects(result, write.failure);
      else await result;
      if (record === "cap") {
        assert.deepEqual(
          {
            alive: alive(number),
            turn: stream.streamStatus(id, key).turn,
            charges: charges.mock.calls.map((call) => call.arguments[2]),
            cost: (await svc.getReview(id)).cost,
          },
          { alive: false, turn: "idle", charges: [5], cost: 5 },
        );
      } else {
        const saved = await svc.getReview(id);
        assert.equal(saved.cost, fail && record === "session cost" ? 0 : 2);
        assert.equal(saved.runs.at(-1)?.costUsd, fail ? 0 : 2);
        child.check(120_000);
      }
    } finally {
      proceed.release();
      await result.catch(() => {});
      if (hold) hold.mock.restore();
      write.restore();
    }
    if (fail && (record === "session cost" || record === "run cost")) {
      assert.equal(await stream.interruptStream(id, key), true);
      await queuedIdle.promise;
      assert.equal(charges.mock.callCount(), 2);
      await charges.mock.calls[1].result;
      const saved = await svc.getReview(id);
      assert.equal(saved.cost, 3);
      assert.equal(saved.runs.at(-1)?.costUsd, 3);
    }
  });
}

for (const fail of [false, true]) {
  test(`Raise cap leaves no idle child when a concurrent tmux Stop ${fail ? "fails" : "succeeds"}`, async (t) => {
    const number = fail ? 471 : 470;
    const child = capChild(t, number, [], { tmux: true });
    const { id, runs } = await child.start();
    await writeReviewRun(id, { ...runs.at(-1)!, status: "capped" });
    const migrating = signal();
    const checking = signal();
    const migrate = signal();
    const finish = signal();
    let calls = 0;
    t.mock.method(svc.prReviewTools, "killTtyd", () => {});
    t.mock.method(doneStopTools, "has", async () => {
      if (++calls === 1) {
        migrating.release();
        await migrate.promise;
      } else {
        checking.release();
        await finish.promise;
        if (fail) throw new Error("tmux check failed");
      }
      return false;
    });
    const raise = svc.setCap(id, 7);
    await migrating.promise;
    const stop = svc.stopReview(id, "user");
    await checking.promise;
    migrate.release();
    try {
      await assert.rejects(raise, { code: "session-busy" });
    } finally {
      finish.release();
      if (fail) await assert.rejects(stop, { code: "tmux-check-failed" });
      else await stop;
    }
    assert.equal(
      launchesOf(number).length,
      1,
      "Stop blocks Continue before launch",
    );
    const stored = await svc.getReview(id);
    assert.equal(stored.runtime, "stream");
    assert.equal(stored.runs.at(-1)?.status, "capped");
    assert.equal(
      alive(number),
      false,
      "A refused Continue must retire the child on the capped run",
    );
  });
}

for (const fail of [false, true]) {
  test(`chat counts tmux spend after a ${fail ? "failed" : "successful"} cost base write`, async (t) => {
    const number = fail ? 481 : 480;
    const child = capChild(t, number, [], { tmux: true });
    const { id, runs } = await child.start();
    MOVE_SCENARIOS[number][1] = {
      turns: [costTurn(1), [{ type: "wait" }]],
    };
    const run = runs.at(-1)!;
    await writeReviewRun(id, {
      ...run,
      status: "waiting",
      costUsd: 2,
      findings: [capFinding],
    });
    t.mock.method(doneStopTools, "has", () => Promise.resolve(false));
    t.mock.method(svc.prReviewTools, "killTtyd", () => {});
    const write = failCapWrite(
      t,
      insideReviews(id, "runs", run.id),
      fail ? 1 : 0,
    );
    const port = svc.reviewStreamPort;
    const charge = port.addCost.bind(port);
    const charged = signal();
    const turn = watchChatTurn(t, id);
    t.mock.method(
      port,
      "addCost",
      async (...args: Parameters<typeof charge>) => {
        await charge(...args);
        charged.release();
      },
    );
    try {
      const recheck = svc.recheckFinding(id, run.id, capFinding.id);
      if (fail) await assert.rejects(recheck, write.failure);
      else await recheck;
    } finally {
      write.restore();
    }
    if (fail) {
      assert.equal((await svc.getReview(id)).runtime, "tmux");
      await svc.recheckFinding(id, run.id, capFinding.id);
    }
    await answerCostTurn(child, turn);
    await charged.promise;
    assert.equal((await svc.getReview(id)).cost, 1);
    await child.chat();
    child.check(80_000);
  });
}

for (const [number, interrupted, title] of [
  [492, false, "chat counts completed work when the result reports cost"],
  [490, true, "chat counts interrupted work when the result reports cost"],
] as const) {
  test(title, async (t) => {
    const child = capChild(t, number, [
      [
        {
          type: "ask",
          tool: "Bash",
          input: { command: "ls" },
          interruptCost: 2,
        },
        { type: "result", cost: 2 },
      ],
    ]);
    const { id } = await child.start();
    const turn = watchChatTurn(t, id);
    const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
    await child.chat();
    await turn.request;
    child.usage(80_000);
    assert.equal(svc.withTurnCost(await svc.getReview(id)).turnCostUsd, 2);
    if (interrupted) {
      assert.equal(await stream.interruptStream(id, child.key), true);
    } else {
      const [question] = stream.streamStatus(id, child.key).requests;
      await stream.answerStream(id, child.key, question.id, {
        choice: "allow_once",
      });
    }
    await turn.idle;
    const [charge] = charges.mock.calls;
    assert.equal(charge.arguments[2], 2);
    await charge.result;
    assert.equal((await svc.getReview(id)).runs.at(-1)?.costUsd, 2);
    await child.chat();
    child.usage(119_999);
    child.check(120_000);
  });
}

function watchChatTurn(
  t: TestContext,
  id: string,
  { waitForWorkingBeforeIdle = false } = {},
) {
  const port = svc.reviewStreamPort;
  const state = port.setState.bind(port);
  const working = signal();
  let workingWrite: ReturnType<typeof state> | undefined;
  const request = signal();
  const idle = signal();
  const states = t.mock.method(
    port,
    "setState",
    async (...args: Parameters<typeof state>) => {
      if (waitForWorkingBeforeIdle && args[0] === id && args[2] === "idle")
        await workingWrite;
      const write = state(...args);
      if (args[0] === id && args[2] === "working") workingWrite = write;
      await write;
      if (args[0] !== id) return;
      if (args[2] === "working") working.release();
      if (args[2] === "permission_prompt") request.release();
      if (args[2] === "idle") idle.release();
    },
  );
  return {
    working: working.promise,
    request: request.promise,
    idle: idle.promise.finally(() => states.mock.restore()),
  };
}

function costTurn(cost: number) {
  return [
    { type: "ask", tool: "Bash", input: { command: "ls" } },
    { type: "result", cost },
  ];
}

/** Hold the result until the working write lands so idle can close the running turn. */
async function answerCostTurn(
  child: ReturnType<typeof capChild>,
  turn: ReturnType<typeof watchChatTurn>,
) {
  await turn.request;
  await turn.working;
  const [question] = stream.streamStatus(child.id, child.key).requests;
  await stream.answerStream(child.id, child.key, question.id, {
    choice: "allow_once",
  });
  await turn.idle;
}

function interruptibleChat(interruptCost?: number) {
  return [
    {
      type: "ask",
      tool: "Bash",
      input: { command: "ls" },
      interruptCost,
      omitCost: interruptCost === undefined,
    },
  ];
}

for (const status of ["waiting", "done"] as const) {
  test(`chat at the cap on a ${status} run stops the child and refuses another launch`, async (t) => {
    const number = status === "done" ? 501 : 500;
    const child = capChild(t, number, [], { forwardInterrupt: true });
    const { id, runs } = await child.start();
    await stream.stopStream(child.key);
    await writeReviewRun(id, {
      ...runs.at(-1)!,
      status,
    });
    MOVE_SCENARIOS[number][1] = { turns: [interruptibleChat(5)] };
    const launches = t.mock.method(svc.prReviewTools, "launch", {});
    const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
    const turn = watchChatTurn(t, id);
    await child.chat();
    await turn.request;
    child.check(200_000);
    await turn.idle;
    assert.equal(charges.mock.callCount(), 1);
    const [charge] = charges.mock.calls;
    assert.equal(charge.arguments[2], 5);
    await charge.result;
    const run = (await svc.getReview(id)).runs.at(-1)!;
    assert.equal(run.costUsd, 5);
    assert.equal(run.status, status === "done" ? "done" : "capped");
    assert.equal(alive(number), false);
    await assert.rejects(child.chat(), {
      code: "cap-reached",
      details: {
        message:
          "This run reached its $5.00 spend cap. Raise the cap or run the review again.",
      },
    });
    assert.deepEqual(
      launches.mock.calls.map((call) => call.arguments[0].budgetUsd),
      [5],
    );
  });
}

test("a cumulative result counts the first turn once when it reports cost", async (t) => {
  const number = 502;
  const child = capChild(
    t,
    number,
    [interruptibleChat(2), interruptibleChat(1)],
    { forwardInterrupt: true },
  );
  const { id } = await child.start();
  const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
  const first = watchChatTurn(t, id);
  await child.chat();
  await first.request;
  child.usage(80_000);
  assert.equal(await stream.interruptStream(id, child.key), true);
  await first.idle;
  assert.equal(charges.mock.callCount(), 1);
  await charges.mock.calls[0].result;

  const second = watchChatTurn(t, id);
  await child.chat();
  await second.request;
  child.usage(119_999);
  child.check(120_000);
  await second.idle;
  assert.deepEqual(
    charges.mock.calls.map((call) => call.arguments[2]),
    [2, 1],
  );
  await charges.mock.calls.at(-1)!.result;
  assert.equal((await svc.getReview(id)).runs.at(-1)?.costUsd, 3);
  const launches = t.mock.method(svc.prReviewTools, "launch", {});
  await svc.setCap(id, 6);
  assert.equal(launches.mock.calls[0].arguments[0].budgetUsd, 3);
});

test("usage above the launch budget counts only that budget when the result reports cost", async (t) => {
  const number = 504;
  const child = capChild(t, number, [], { forwardInterrupt: true });
  const { id, runs } = await child.start();
  await stream.stopStream(child.key);
  await writeReviewRun(id, {
    ...runs.at(-1)!,
    status: "waiting",
    costUsd: 2,
    costAtStartUsd: -2,
  });
  MOVE_SCENARIOS[number][1] = { turns: [interruptibleChat(3)] };
  MOVE_SCENARIOS[number][2] = { turns: [[{ type: "wait" }]] };
  const launches = t.mock.method(svc.prReviewTools, "launch", {});
  const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
  const turn = watchChatTurn(t, id);
  await child.chat();
  await turn.request;
  assert.equal(launches.mock.calls[0].arguments[0].budgetUsd, 3);
  child.check(160_000);
  await turn.idle;
  assert.equal(charges.mock.callCount(), 1);
  await charges.mock.calls[0].result;
  await svc.setCap(id, 8);
  if (launches.mock.callCount() === 1) await child.chat();
  assert.equal(launches.mock.calls[1].arguments[0].budgetUsd, 3);
});

test("a done run interrupted just under the cap lets the next chat spend the last cent", async (t) => {
  const number = 506;
  const child = capChild(t, number, [], { forwardInterrupt: true });
  const { id, runs } = await child.start();
  await stream.stopStream(child.key);
  await writeReviewRun(id, { ...runs.at(-1)!, status: "done" });
  MOVE_SCENARIOS[number][1] = { turns: [interruptibleChat(4.99)] };
  MOVE_SCENARIOS[number][2] = { turns: [interruptibleChat(0.01)] };
  const launches = t.mock.method(svc.prReviewTools, "launch", {});
  const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
  const first = watchChatTurn(t, id);
  await child.chat();
  await first.request;
  child.check();
  await first.idle;
  await charges.mock.calls[0].result;
  const run = (await svc.getReview(id)).runs.at(-1)!;
  assert.equal(run.status, "done");
  assert.equal(run.costUsd, 4.99);
  assert.equal(alive(number), false);

  child.resetInterrupts();
  const second = watchChatTurn(t, id);
  await child.chat();
  await second.request;
  assert.equal(launches.mock.calls[1].arguments[0].budgetUsd, 5 - 4.99);
  child.usage(399);
  child.check(400);
  await second.idle;
  await charges.mock.calls[1].result;
  assert.equal((await svc.getReview(id)).runs.at(-1)?.status, "done");
});

/**
 * The timer discards capStopTimedOut().catch(...). Observe only the
 * synchronous tick so we can await the handler even if it skips the stop.
 */
async function fireCapTimer(t: TestContext) {
  const handlers = t.mock.method(Promise.prototype, "catch", {});
  try {
    t.mock.timers.tick(svc.prReviewTools.capStopWaitMs);
  } finally {
    handlers.mock.restore();
    t.mock.timers.reset();
  }
  await Promise.all(
    handlers.mock.calls.map((call) => Promise.resolve(call.result)),
  );
}

for (const [number, again, name] of [
  [507, true, "a done run's cap timer leaves the next run and its child alone"],
  [508, false, "a done run's cap timer stops its child when no new run starts"],
] as const) {
  test(name, async (t) => {
    const child = capChild(t, number, [], { forwardInterrupt: true });
    const { id, runs } = await child.start();
    await stream.stopStream(child.key);
    const done = runs.at(-1)!;
    await writeReviewRun(id, { ...done, status: "done" });
    MOVE_SCENARIOS[number][1] = { turns: [interruptibleChat()] };
    MOVE_SCENARIOS[number][2] = { turns: [[{ type: "wait" }]] };
    const turn = watchChatTurn(t, id);
    await child.chat();
    await turn.request;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    child.check();
    await turn.idle;

    const current = again ? await svc.runAgain(id) : await svc.getReview(id);
    const run = current.runs.at(-1)!;
    assert.equal(run.id !== done.id, again);
    assert.equal(alive(number), true);
    const stops = t.mock.method(svc.prReviewTools, "stopStream", {});

    await fireCapTimer(t);
    if (!again)
      assert.deepEqual(stops.mock.calls[0].arguments, [
        child.key,
        stream.CAP_REASON,
      ]);

    const latest = (await svc.getReview(id)).runs.at(-1)!;
    assert.equal(latest.id, run.id);
    assert.deepEqual(
      {
        capped: latest.status === "capped",
        alive: alive(number),
        stopped: stops.mock.calls.some(
          (call) => call.arguments[0] === child.key,
        ),
      },
      { capped: false, alive: again, stopped: !again },
    );
  });
}

async function reviewWithUnwrittenRunCost(t: TestContext, number: number) {
  const child = capChild(t, number);
  const { id, runs } = await child.start();
  const directory = insideReviews(id, "runs", runs.at(-1)!.id);
  const write = failCapWrite(t, directory, 1);
  try {
    await assert.rejects(
      svc.reviewStreamPort.addCost(id, child.key, 2),
      write.failure,
    );
  } finally {
    write.restore();
  }
  const saved = await svc.getReview(id);
  assert.equal(saved.cost, 2);
  assert.equal(saved.runs.at(-1)?.costUsd, 0);
  return { id, directory, saved };
}

async function retryRunAgain(t: TestContext, id: string) {
  const turn = watchChatTurn(t, id);
  await svc.runAgain(id);
  await turn.working;
  const saved = await svc.getReview(id);
  assert.equal(saved.runs.length, 2);
  assert.equal(saved.runs[0].costUsd, 2);
  assert.equal(saved.runs[1].costAtStartUsd, 2);
  assert.equal(saved.runs[1].costUsd, 0);
}

test("Run again refuses a failed previous run write and still allows Stop or retry", async (t) => {
  for (const number of [510, 511]) {
    const { id, directory, saved } = await reviewWithUnwrittenRunCost(
      t,
      number,
    );
    const write = failCapWrite(t, directory, 1);
    try {
      await assert.rejects(svc.runAgain(id), write.failure);
    } finally {
      write.restore();
    }
    assert.deepEqual(await svc.getReview(id), saved);
    assert.equal(alive(number), true);
    assert.equal(launchesOf(number).length, 1);
    if (number === 510) {
      assert.equal((await svc.stopReview(id, "user")).state, "stopped");
      assert.equal(alive(number), false);
    } else await retryRunAgain(t, id);
  }
});

test("a failed run creation leaves the previous run last with its cost saved", async (t) => {
  const { id, saved } = await reviewWithUnwrittenRunCost(t, 512);
  const write = failCapWrite(t, insideReviews(id, "runs"), 1);
  try {
    await assert.rejects(svc.runAgain(id), write.failure);
  } finally {
    write.restore();
  }
  const previous = await svc.getReview(id);
  assert.equal(previous.runs.length, 1);
  assert.equal(previous.runs[0].id, saved.runs[0].id);
  assert.equal(previous.runs[0].costUsd, 2);
  await retryRunAgain(t, id);
});

test("Run again counts an old child result during setup only in the previous run", async (t) => {
  const number = 513;
  const child = capChild(t, number, [costTurn(2)]);
  const { id } = await child.start();
  const port = svc.reviewStreamPort;
  const charge = port.addCost.bind(port);
  const release = signal();
  const charges = t.mock.method(
    port,
    "addCost",
    async (...args: Parameters<typeof charge>) => {
      await release.promise;
      return charge(...args);
    },
  );
  const first = watchChatTurn(t, id, { waitForWorkingBeforeIdle: true });
  await child.chat();
  await answerCostTurn(child, first);
  t.mock.method(svc.prReviewTools, "updateWorktree", async () => {
    release.release();
    await charges.mock.calls[0].result;
    return SHA;
  });
  MOVE_SCENARIOS[number][1] = { turns: [costTurn(3)] };
  const next = watchChatTurn(t, id);
  await svc.runAgain(id);
  await answerCostTurn(child, next);
  await charges.mock.calls[1].result;
  const saved = await svc.getReview(id);
  assert.equal(saved.cost, 3);
  assert.equal(saved.runs[0].costUsd, 2);
  assert.equal(saved.runs[1].costAtStartUsd, 2);
  assert.equal(saved.runs[1].costUsd, 1);
});

async function finishCostChat(
  t: TestContext,
  child: ReturnType<typeof capChild>,
) {
  const turn = watchChatTurn(t, child.id);
  const charges = t.mock.method(svc.reviewStreamPort, "addCost", {});
  try {
    await child.chat();
    await answerCostTurn(child, turn);
    assert.equal(charges.mock.callCount(), 1);
    await charges.mock.calls[0].result;
    return await svc.getReview(child.id);
  } finally {
    charges.mock.restore();
  }
}

test("a resumed chat counts a failed session write once after the child stops", async (t) => {
  const number = 514;
  const child = capChild(t, number, [costTurn(1), costTurn(2)]);
  const { id } = await child.start();
  assert.equal((await finishCostChat(t, child)).cost, 1);
  const write = failCapWrite(t, insideReviews(id), 1);
  try {
    await assert.rejects(finishCostChat(t, child), write.failure);
  } finally {
    write.restore();
  }
  const before = await svc.getReview(id);
  assert.equal(before.cost, 1);
  assert.equal(before.runs.at(-1)?.costUsd, 1);
  await stream.stopStream(child.key);
  MOVE_SCENARIOS[number][1] = { turns: [costTurn(4)] };
  const saved = await finishCostChat(t, child);
  assert.equal(launchesOf(number)[1].resumeId, CLAUDE_SID);
  assert.equal(saved.cost, 4);
  assert.equal(saved.runs.at(-1)?.costUsd, 4);
});

test("a resumed review without childTotal counts only the new turn", async (t) => {
  const number = 515;
  const child = capChild(t, number, [costTurn(1)]);
  await child.start();
  const saved = await finishCostChat(t, child);
  await stream.stopStream(child.key);
  const legacy = { ...saved, childTotal: undefined };
  await writeReviewSession(legacy);
  MOVE_SCENARIOS[number][1] = { turns: [costTurn(2)] };
  const resumed = await finishCostChat(t, child);
  assert.equal(launchesOf(number)[1].resumeId, CLAUDE_SID);
  assert.equal(resumed.cost, 2);
  assert.equal(resumed.runs.at(-1)?.costUsd, 2);
});

test("a launch without a resume id requires a saved reset and counts the first total in full", async (t) => {
  const number = 516;
  const child = capChild(t, number, [costTurn(1)]);
  const { id } = await child.start();
  const saved = await finishCostChat(t, child);
  await stream.stopStream(child.key);
  const fresh = { ...saved, claudeSessionId: undefined, childTotal: 1 };
  await writeReviewSession(fresh);
  const write = failCapWrite(t, insideReviews(id), 1);
  try {
    await assert.rejects(child.chat(), write.failure);
  } finally {
    write.restore();
  }
  assert.equal(launchesOf(number).length, 1);
  assert.equal((await svc.getReview(id)).cost, 1);
  MOVE_SCENARIOS[number][1] = { turns: [costTurn(2)] };
  const next = await finishCostChat(t, child);
  assert.equal(launchesOf(number)[1].resumeId, undefined);
  assert.equal(next.cost, 3);
  assert.equal(next.runs.at(-1)?.costUsd, 3);
});

test("a short turn leaves the run waiting and allows Run again", async () => {
  const number = 518;
  MOVE_SCENARIOS[number] = [{}];
  const { id, runs } = await idleReviewOnA(number, false);
  const key = keyOf(number);
  try {
    await writeReviewRun(id, { ...runs.at(-1)!, status: "waiting" });
    await svc.getReview(id);

    const working = svc.reviewStreamPort.setState(id, key, "working");
    const idle = svc.reviewStreamPort.setState(id, key, "idle");
    await Promise.all([working, idle]);

    const saved = await readReviewSession(id);
    assert.equal(saved?.runs.at(-1)?.status, "waiting");
    await assert.doesNotReject(svc.runAgain(id));
  } finally {
    await svc.stopReview(id, "user");
  }
});

test("a quick permission prompt leaves the run waiting", async () => {
  const number = 519;
  MOVE_SCENARIOS[number] = [{}];
  const { id, runs } = await idleReviewOnA(number, false);
  const key = keyOf(number);
  try {
    await writeReviewRun(id, { ...runs.at(-1)!, status: "waiting" });
    await svc.getReview(id);

    const working = svc.reviewStreamPort.setState(id, key, "working");
    const prompt = svc.reviewStreamPort.setState(id, key, "permission_prompt");
    await Promise.all([working, prompt]);

    const saved = await readReviewSession(id);
    assert.equal(saved?.runs.at(-1)?.status, "waiting");
  } finally {
    await svc.stopReview(id, "user");
  }
});

test("a short turn without a live child leaves the run waiting", async () => {
  const number = 520;
  MOVE_SCENARIOS[number] = [{}];
  const { id, runs } = await idleReviewOnA(number, false);
  const key = keyOf(number);
  try {
    await stream.stopStream(key);
    await writeReviewRun(id, { ...runs.at(-1)!, status: "waiting" });
    await svc.getReview(id);
    assert.equal(alive(number), false);

    const working = svc.reviewStreamPort.setState(id, key, "working");
    const idle = svc.reviewStreamPort.setState(id, key, "idle");
    await Promise.all([working, idle]);

    const saved = await readReviewSession(id);
    assert.equal(saved?.runs.at(-1)?.status, "waiting");
  } finally {
    await svc.stopReview(id, "user");
  }
});

test("resuming after a permission prompt keeps the run running", async () => {
  const number = 521;
  MOVE_SCENARIOS[number] = [{}];
  const { id, runs } = await idleReviewOnA(number, false);
  const key = keyOf(number);
  try {
    await writeReviewRun(id, { ...runs.at(-1)!, status: "running" });
    await svc.getReview(id);

    const prompt = svc.reviewStreamPort.setState(id, key, "permission_prompt");
    const working = svc.reviewStreamPort.setState(id, key, "working");
    await Promise.all([prompt, working]);

    const saved = await readReviewSession(id);
    assert.equal(saved?.runs.at(-1)?.status, "running");
  } finally {
    await svc.stopReview(id, "user");
  }
});

test("finished findings mark an over-cap run done", async (t) => {
  const number = 522;
  MOVE_SCENARIOS[number] = [{}];
  const close = t.mock.fn();
  const watch = t.mock.method(fs, "watch", () => ({ close }));
  syncBuiltinESMExports();
  t.after(() => {
    watch.mock.restore();
    syncBuiltinESMExports();
  });
  const { id, runs } = await idleReviewOnA(number, false);
  const key = keyOf(number);
  const run = runs.at(-1)!;
  try {
    await writeReviewRun(id, { ...run, status: "running", capUsd: 1 });
    await svc.getReview(id);
    writeFindings(run.findingsPath, "done");

    const cost = svc.reviewStreamPort.addCost(id, key, 2);
    const idle = svc.reviewStreamPort.setState(id, key, "idle");
    await Promise.all([cost, idle]);

    const saved = await readReviewSession(id);
    assert.equal(saved?.runs.at(-1)?.status, "done");
  } finally {
    await svc.stopReview(id, "user");
  }
});
