import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../test-support/fake-claude-stream.js");
const { prReviewsRouter } = await import("./pr-reviews.route.js");
const svc = await import("../services/orchestration/pr-review-session.js");
const stream = await import("../services/orchestration/stream-session.js");
const { doneStopTools } =
  await import("../services/orchestration/done-stop.js");
const { insideReviews, writeReviewSession } =
  await import("../store/review.store.js");

const script = writeFakeClaudeStream(env.binDir);
const SHA = "a".repeat(40);
const ID = "acme__api__12";
const CLAUDE_SID = "33333333-3333-4333-8333-333333333333";
const FIXTURE = path.resolve(
  import.meta.dirname,
  "../test-support/fixtures/transcripts/full-session.jsonl",
);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const playbooks = path.join(env.dispatchDir, "playbooks");
fs.mkdirSync(playbooks, { recursive: true });
fs.writeFileSync(
  path.join(playbooks, "colleague.md"),
  "---\nname: Colleague review\nreview: both\n---\nReview it.\n\n{extra}",
);
const cwd = fs.mkdtempSync(path.join(env.root, "child-"));
const log = path.join(cwd, "stdin.log");
const SCENARIOS = [
  {
    turns: [
      [{ type: "result", cost: 1 }],
      [
        { type: "text", text: "a.ts is fine" },
        { type: "result", cost: 2.5 },
      ],
    ],
  },
  { startCost: 3.5, turns: [[{ type: "result", cost: 0.5 }]] },
];
const launches: { resumeId?: string; budgetUsd: number }[] = [];
let releaseWorktree: (() => void) | undefined;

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
  updateWorktree: () =>
    new Promise<string>((resolve) => {
      releaseWorktree = () => {
        resolve(SHA);
      };
    }),
  launch: (input: { resumeId?: string; budgetUsd: number }) => {
    const scenario = path.join(cwd, `scenario-${launches.length}.json`);
    fs.writeFileSync(
      scenario,
      JSON.stringify({ sessionId: CLAUDE_SID, ...SCENARIOS[launches.length] }),
    );
    launches.push({ resumeId: input.resumeId, budgetUsd: input.budgetUsd });
    return Promise.resolve({
      argv: fakeStreamArgv(script),
      env: {
        ...process.env,
        FAKE_CLAUDE_STREAM_SCENARIO: scenario,
        FAKE_CLAUDE_STREAM_LOG: log,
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

const app = express();
app.use("/api", express.json({ limit: "10mb" }), prReviewsRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  releaseWorktree?.();
  await stream.stopAllStreams();
  server.close();
  env.cleanup();
});

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: (text ? JSON.parse(text) : null) as Record<string, unknown> | null,
  };
}

const lastRun = async () => (await svc.getReview(ID)).runs.at(-1)!;

/** The user messages the fake child read on stdin, in order. */
function userMessages(): unknown[] {
  return fs
    .readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { stdin?: string })
    .flatMap((e) =>
      e.stdin
        ? [
            JSON.parse(e.stdin) as {
              type: string;
              message?: { content: unknown };
            },
          ]
        : [],
    )
    .filter((f) => f.type === "user")
    .map((f) => f.message?.content);
}

test("the review chat routes answer the stream status, the model and the transcript of a stream review", async () => {
  const started = await call("POST", "/pr-reviews", {
    owner: "acme",
    repo: "api",
    number: 12,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  });
  assert.equal(started.status, 201);
  await waitFor(
    async () => (await lastRun()).status === "waiting",
    5000,
    "first turn ended",
  );
  const status = await call("GET", `/pr-reviews/${ID}/stream`);
  assert.equal(status.status, 200);
  assert.equal(status.json?.alive, true);
  assert.equal(status.json?.turn, "idle");

  const model = await call("GET", `/pr-reviews/${ID}/model`);
  assert.equal(model.status, 200);
  assert.equal(model.json?.effort, "high");
  assert.equal(model.json?.busy, false);

  const session = await svc.getReview(ID);
  const dir = path.join(
    insideReviews(ID, "claude-config"),
    "projects",
    session.worktreePath.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(FIXTURE, path.join(dir, `${CLAUDE_SID}.jsonl`));
  const page = await call("GET", `/pr-reviews/${ID}/transcript?limit=20`);
  assert.equal(page.status, 200);
  assert.equal(page.json?.found, true);
  assert.equal(
    (await call("GET", `/pr-reviews/${ID}/transcript?limit=0`)).status,
    400,
  );

  const sse = await fetch(
    `${base}/pr-reviews/${ID}/transcript/stream?generation=g1`,
  );
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get("content-type") ?? "", /text\/event-stream/);
  await sse.body?.cancel();
});

test("a chat over the cap after a finished run is refused with the cap sentence, and a raise lets the next message through with its attachments", async () => {
  const run = await lastRun();
  fs.writeFileSync(
    run.findingsPath,
    JSON.stringify({ version: 1, headSha: SHA, status: "done", findings: [] }),
  );
  await waitFor(
    async () => (await lastRun()).status === "done",
    3000,
    "run done",
  );

  const asked = await call("POST", `/pr-reviews/${ID}/input`, {
    text: "What about a.ts?",
  });
  assert.equal(asked.status, 200);
  assert.equal(asked.json?.result, "confirmed");
  await waitFor(
    () => Promise.resolve(!svc.prReviewTools.streamAlive(`review:${ID}`)),
    5000,
    "child stopped at the cap",
  );
  assert.equal((await lastRun()).status, "done");

  const refused = await call("POST", `/pr-reviews/${ID}/input`, {
    text: "And b.ts?",
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.json?.error, "cap-reached");
  assert.match(String(refused.json?.message), /spend cap/);
  assert.equal(launches.length, 1);

  const raised = await call("POST", `/pr-reviews/${ID}/cap`, { capUsd: 6 });
  assert.equal(raised.status, 200);
  assert.equal((await lastRun()).status, "done");
  assert.equal(launches.length, 1);

  const session = await svc.getReview(ID);
  fs.mkdirSync(session.worktreePath, { recursive: true });
  const sent = await call("POST", `/pr-reviews/${ID}/input`, {
    text: "And b.ts?",
    attachments: [
      { name: "shot.png", data: PNG.toString("base64") },
      { name: "notes.txt", data: Buffer.from("hello").toString("base64") },
    ],
  });
  assert.equal(sent.status, 200);
  assert.deepEqual(launches[1], { resumeId: CLAUDE_SID, budgetUsd: 2.5 });

  await waitFor(
    () => Promise.resolve(userMessages().length === 3),
    3000,
    "message with attachments read",
  );
  const content = userMessages().at(-1) as {
    type: string;
    text?: string;
  }[];
  assert.equal(content[1]?.type, "image");
  const named = /Attached files: (\S+)/.exec(content[0]?.text ?? "")?.[1];
  assert.ok(named);
  const uploads = path.join(
    fs.realpathSync(session.worktreePath),
    ".dispatch-uploads",
  );
  assert.equal(path.dirname(fs.realpathSync(named)), uploads);
});

test("a chat message is refused while Run again moves the worktree", async () => {
  await waitFor(
    async () => !svc.prReviewTools.streamBusy(`review:${ID}`),
    5000,
    "turn ended",
  );
  const again = svc.runAgain(ID);
  await waitFor(
    () => Promise.resolve(releaseWorktree !== undefined),
    3000,
    "Run again moves the worktree",
  );
  const refused = await call("POST", `/pr-reviews/${ID}/input`, {
    text: "hello",
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.json?.error, "run-in-progress");
  releaseWorktree?.();
  await again;
});

test("a review chat route refuses a review that runs in tmux, and an unknown review", async () => {
  const session = await svc.getReview(ID);
  await writeReviewSession({
    ...session,
    id: "acme__api__13",
    number: 13,
    runtime: undefined,
    tmuxSession: "dispatch-pr-13",
  });
  for (const route of ["stream", "model", "transcript"]) {
    const res = await call("GET", `/pr-reviews/acme__api__13/${route}`);
    assert.equal(res.status, 409, route);
    assert.equal(res.json?.error, "no-stream-session");
  }
  const input = await call("POST", "/pr-reviews/acme__api__13/input", {
    text: "hi",
  });
  assert.equal(input.json?.error, "no-stream-session");
  assert.equal(
    (await call("GET", "/pr-reviews/acme__api__99/stream")).status,
    404,
  );
});
