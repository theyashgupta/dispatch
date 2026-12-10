import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { ReviewPayload } from "../../../shared/pr-review-payload.js";
import { MODEL_VALUE } from "../../../shared/session-model.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const svc = await import("./pr-review-session.js");
const { doneStopTools } = await import("./done-stop.js");
const store = await import("../../store/review.store.js");
const { prReviewTools: tools, reviewLaunch } = svc;
after(() => env.cleanup());

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const ID = "acme__api__12";
const root = path.join(env.root, "sessions");
const playbooks = path.join(env.dispatchDir, "playbooks");
fs.mkdirSync(playbooks, { recursive: true });
fs.writeFileSync(
  path.join(playbooks, "colleague.md"),
  "---\nname: Colleague review\nreview: colleague\n---\nReview it.\n\n{extra}",
);
fs.writeFileSync(
  path.join(playbooks, "own.md"),
  "---\nname: Own review\nreview: own\n---\nCheck it.",
);

const PATCH = "@@ -1,2 +1,3 @@\n a\n+b\n c";
let pr = {
  state: "open" as "open" | "closed" | "merged",
  headSha: SHA,
  author: "mchen",
};
const sent: string[] = [];
const streamStops: string[] = [];
const posted: ReviewPayload[] = [];
const killed: string[] = [];
const ttydKilled: string[] = [];
const removed: string[] = [];
const resolved: string[] = [];
let launchInput: Parameters<typeof tools.launch>[0] | undefined;
let live = true;
let alive = true;
let busy = false;
const fakeLaunch = { argv: ["claude"], env: {}, cwd: "/" };

Object.assign(tools, {
  prState: () => Promise.resolve(pr),
  prFiles: () => Promise.resolve([{ filename: "src/a.ts", patch: PATCH }]),
  reviewComments: () => Promise.resolve([{ author: "x", body: "old note" }]),
  postReview: (_o: string, _r: string, _n: number, payload: ReviewPayload) => {
    posted.push(payload);
    return Promise.resolve({ url: "https://github.com/acme/api/pull/12#r1" });
  },
  resolvePrItem: (
    owner: string,
    repo: string,
    number: number,
    state: string,
  ) => {
    resolved.push(`${owner}/${repo}#${number} ${state}`);
    return Promise.resolve(true);
  },
  login: () => Promise.resolve("yash"),
  matchBoardRepo: (repo: string) =>
    Promise.resolve(
      repo === "acme/api"
        ? {
            boardKey: DEFAULT_BOARD_KEY,
            repoPath: "/repo/api",
            repo: "acme/api",
            workspaceRoot: root,
          }
        : null,
    ),
  waitForMemory: () => Promise.resolve({ ok: true }),
  assertSandboxAvailable: () => {},
  prepareWorktree: () => Promise.resolve(SHA),
  updateWorktree: () => Promise.resolve(NEW_SHA),
  removeWorktree: (_r: string, worktreePath: string) => {
    removed.push(worktreePath);
    return Promise.resolve();
  },
  launch: (input: Parameters<typeof tools.launch>[0]) => {
    launchInput = input;
    return Promise.resolve(fakeLaunch);
  },
  startStream: (_o: string, _k: string, _l: unknown, text: string) => {
    sent.push(text);
    return Promise.resolve();
  },
  sendStream: (_o: string, _k: string, text: string) => {
    sent.push(text);
    return Promise.resolve("sent");
  },
  stopStream: (key: string) => {
    streamStops.push(key);
    return Promise.resolve();
  },
  streamBusy: () => busy,
  streamAlive: () => alive,
  hasSession: () => Promise.resolve(live),
  killTtyd: (tmux: string) => {
    ttydKilled.push(tmux);
  },
});
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: (tmux: string) => {
    killed.push(tmux);
    return Promise.resolve();
  },
  terminate: () => Promise.resolve(),
});

beforeEach(() => {
  sent.length = 0;
});

const start = {
  owner: "acme",
  repo: "api",
  number: 12,
  playbook: "Colleague review",
  model: "claude-opus-5-5",
  effort: "high",
  capUsd: 3,
};

const findings = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: 1,
    headSha: SHA,
    status: "done",
    findings: [
      {
        id: "f1",
        file: "src/a.ts",
        line: 2,
        severity: "blocker",
        comment: "C1",
        reason: "R1",
      },
      {
        id: "f2",
        file: "src/a.ts",
        line: 40,
        severity: "nit",
        comment: "C2",
        reason: "R2",
      },
    ],
    ...over,
  });

const lastRun = async () => (await svc.getReview(ID)).runs.at(-1)!;

test("the review launch carries no GitHub credential, points gh at an empty folder and loads no project settings or MCP server", () => {
  const ghConfigDir = path.join(env.root, "gh-empty");
  const launch = reviewLaunch({
    claudePath: "/bin/claude",
    claudeArgs: ["--dangerously-skip-permissions", "--model", "x"],
    model: "claude-opus-5-5",
    effort: "high",
    ghConfigDir,
  });
  const credentials = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "SSH_AUTH_SOCK",
  ];
  for (const name of credentials) {
    assert.equal(launch.env[name], "", name);
    assert.ok(!launch.argv.some((a) => a.startsWith(`${name}=`)), name);
    const unset = launch.argv.indexOf(name);
    assert.equal(launch.argv[unset - 1], "-u", name);
  }
  assert.equal(launch.argv[0], "env");
  assert.equal(launch.env.GH_CONFIG_DIR, ghConfigDir);
  assert.ok(launch.argv.includes(`GH_CONFIG_DIR=${ghConfigDir}`));
  assert.ok(launch.argv.includes("GIT_CONFIG_VALUE_0="));
  assert.equal(launch.env.GIT_CONFIG_KEY_0, "credential.helper");
  assert.equal(launch.env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(launch.env.GIT_CONFIG_GLOBAL, "/dev/null");
  const claude = launch.argv.indexOf("/bin/claude");
  assert.ok(claude > launch.argv.indexOf("GIT_CONFIG_VALUE_0="));
  assert.deepEqual(launch.argv.slice(claude), [
    "/bin/claude",
    "--model",
    "claude-opus-5-5",
    "--effort",
    "high",
    "--dangerously-skip-permissions",
    "--setting-sources",
    "user",
    "--strict-mcp-config",
  ]);
  assert.ok(!launch.argv.includes("--mcp-config"));
});

test("a model id the CLI listed for the chat reaches the next review launch whole", () => {
  const launch = reviewLaunch({
    claudePath: "/bin/claude",
    claudeArgs: [],
    model: "claude-sonnet-5-5[1m]",
    effort: "low",
    ghConfigDir: path.join(env.root, "gh-empty"),
  });
  const claude = launch.argv.indexOf("/bin/claude");
  assert.deepEqual(launch.argv.slice(claude + 1, claude + 5), [
    "--model",
    "claude-sonnet-5-5[1m]",
    "--effort",
    "low",
  ]);
  assert.ok(!MODEL_VALUE.test("claude-opus-5-5:high"));
});

test("start refuses an unknown playbook, the wrong case, a closed PR and a repo with no clone", async () => {
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (err: { code?: string }) => err.code,
    );
  assert.equal(
    await code(svc.startReview({ ...start, playbook: "Nope" })),
    "unknown-playbook",
  );
  assert.equal(
    await code(svc.startReview({ ...start, playbook: "Own review" })),
    "playbook-case",
  );
  assert.equal(
    await code(svc.startReview({ ...start, repo: "web" })),
    "no-local-clone",
  );
  pr = { ...pr, state: "closed" };
  resolved.length = 0;
  assert.equal(await code(svc.startReview(start)), "pr-not-open");
  assert.deepEqual(resolved, ["acme/api#12 closed"]);
  pr = { ...pr, state: "open" };
  assert.equal(await svc.listReviews().then((l) => l.length), 0);
});

test("start refuses with review-sandbox-unavailable off macOS and makes nothing", async () => {
  const { assertSandboxAvailable } = await import("./pr-review-sandbox.js");
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const stub = tools.assertSandboxAvailable;
  let prepared = false;
  const prepare = tools.prepareWorktree;
  launchInput = undefined;
  tools.assertSandboxAvailable = assertSandboxAvailable;
  tools.prepareWorktree = () => {
    prepared = true;
    return Promise.resolve(SHA);
  };
  Object.defineProperty(process, "platform", { value: "linux" });
  try {
    await assert.rejects(svc.startReview(start), {
      code: "review-sandbox-unavailable",
      status: 409,
    });
  } finally {
    Object.defineProperty(process, "platform", platform);
    tools.assertSandboxAvailable = stub;
    tools.prepareWorktree = prepare;
  }
  assert.equal(prepared, false);
  assert.equal(launchInput, undefined);
  assert.equal(await svc.listReviews().then((l) => l.length), 0);
});

test("start refuses a repository that is not in the stored board repositories and makes nothing", async () => {
  launchInput = undefined;
  await assert.rejects(
    svc.startReview({ ...start, owner: "other", repo: "api" }),
    (err: Error & { code?: string }) => err.code === "no-local-clone",
  );
  assert.equal(launchInput, undefined);
  assert.equal(await svc.listReviews().then((l) => l.length), 0);
});

test("start makes no card, launches claude on the stream in the PR worktree and sends the kickoff", async () => {
  const session = await svc.startReview(start);
  assert.equal(session.state, "starting");
  assert.equal(session.runtime, "stream");
  assert.equal(session.tmuxSession, undefined);
  assert.equal(session.worktreePath, path.join(root, "pr-acme-api-12"));
  await waitFor(
    async () => (await svc.getReview(ID)).state === "live",
    3000,
    "live",
  );
  assert.deepEqual(launchInput, {
    reviewId: ID,
    cwd: path.join(root, "pr-acme-api-12"),
    model: "claude-opus-5-5",
    effort: "high",
    resumeId: undefined,
    budgetUsd: 3,
  });
  const run = await lastRun();
  assert.equal(run.status, "running");
  const kickoff = sent.at(-1)!;
  assert.ok(kickoff.startsWith("Review it.\n\n## Review context\n"));
  for (const part of [
    `Head commit: ${SHA}`,
    `Findings file: ${run.findingsPath}`,
    "1. Work only in this worktree.",
    "2. Never run git checkout, git switch, git stash or git reset in another directory.",
    "3. Never post to GitHub.",
  ]) {
    assert.ok(kickoff.includes(part), part);
  }
  const context = JSON.parse(
    fs.readFileSync(
      path.join(path.dirname(run.findingsPath), "context.json"),
      "utf8",
    ),
  ) as { reviewComments: unknown[]; isMine: boolean };
  assert.deepEqual(context.reviewComments, [{ author: "x", body: "old note" }]);
  assert.equal(context.isMine, false);
  await assert.rejects(svc.startReview(start), { code: "review-running" });
});

test("the findings watch keeps the last valid list when the file breaks", async () => {
  const run = await lastRun();
  fs.writeFileSync(run.findingsPath, findings());
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  assert.equal((await lastRun()).findings.length, 2);
  fs.writeFileSync(run.findingsPath, "{ broken");
  await waitFor(
    async () => (await lastRun()).findingsError !== undefined,
    3000,
    "error",
  );
  assert.equal((await lastRun()).findings.length, 2);
});

test("the findings watch never follows a findings file that the session made a link", async () => {
  const run = await lastRun();
  const target = path.join(env.root, "home-file.json");
  fs.writeFileSync(target, findings());
  fs.rmSync(run.findingsPath);
  fs.symlinkSync(target, run.findingsPath);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.notEqual((await lastRun()).findingsError, undefined);
  fs.rmSync(run.findingsPath);
  fs.writeFileSync(run.findingsPath, findings());
  await waitFor(
    async () => (await lastRun()).findingsError === undefined,
    3000,
    "regular file read",
  );
});

test("recheck sends its request to the chat", async () => {
  const run = await lastRun();
  await svc.recheckFinding(ID, run.id, "f2");
  assert.ok(
    sent.at(-1)?.startsWith("Read the code of finding f2 at src/a.ts:40"),
  );
  assert.ok(sent.at(-1)?.includes(`at head commit ${SHA}`));
  await assert.rejects(svc.recheckFinding(ID, run.id, "nope"), {
    code: "unknown-finding",
  });
});

test("post sends one COMMENT review with the edited text, moves an out of diff finding to the body and never sends a dismissed one", async () => {
  const run = await lastRun();
  await svc.editFindingComment(ID, run.id, "f1", "Edited");
  await svc.dismissFinding(ID, run.id, "f2", true);
  await assert.rejects(
    svc.postFindings(ID, { runId: run.id, findingIds: ["f1", "f2"] }),
    { code: "dismissed-finding" },
  );
  await svc.dismissFinding(ID, run.id, "f2", false);
  const preview = await svc.previewPost(ID, {
    runId: run.id,
    findingIds: ["f1", "f2"],
  });
  assert.deepEqual(
    preview.inline.map((f) => [f.findingId, f.comment]),
    [["f1", "Edited"]],
  );
  const base = JSON.parse(findings()) as { findings: unknown[] };
  fs.writeFileSync(
    run.findingsPath,
    findings({
      findings: [
        ...base.findings,
        {
          id: "constructor",
          file: "src/a.ts",
          line: 2,
          severity: "nit",
          comment: "C3",
          reason: "R3",
        },
      ],
    }),
  );
  await waitFor(
    async () => (await lastRun()).findings.length === 3,
    3000,
    "three findings",
  );
  const proto = await svc.previewPost(ID, {
    runId: run.id,
    findingIds: ["constructor"],
  });
  assert.equal(proto.inline[0]?.comment, "C3");
  assert.deepEqual(
    preview.body.map((f) => f.findingId),
    ["f2"],
  );
  pr = { ...pr, headSha: NEW_SHA };
  await assert.rejects(
    svc.postFindings(ID, { runId: run.id, findingIds: ["f1"] }),
    {
      code: "head-moved",
    },
  );
  pr = { ...pr, headSha: SHA };
  assert.equal(posted.length, 0);
  const post = await svc.postFindings(ID, {
    runId: run.id,
    findingIds: ["f1", "f2"],
    summary: "S",
  });
  assert.deepEqual(posted, [
    {
      commit_id: SHA,
      event: "COMMENT",
      body: "S\n\n- src/a.ts:40: C2",
      comments: [{ path: "src/a.ts", line: 2, side: "RIGHT", body: "Edited" }],
    },
  ]);
  assert.deepEqual(post.inlineFindingIds, ["f1"]);
  assert.deepEqual(post.bodyFindingIds, ["f2"]);
  assert.equal((await svc.getReview(ID)).posts.length, 1);
});

test("one confirm posts once on a double click", async () => {
  const run = await lastRun();
  const before = posted.length;
  const req = {
    runId: run.id,
    findingIds: ["constructor"],
    confirmId: "confirm-a1",
  };
  const [first, second] = await Promise.allSettled([
    svc.postFindings(ID, req),
    svc.postFindings(ID, req),
  ]);
  assert.equal(posted.length, before + 1);
  assert.equal(second.status, "fulfilled");
  assert.equal(
    second.status === "fulfilled" && second.value.id,
    first.status === "fulfilled" && first.value.id,
  );
});

test("a retry of one confirm after its post finished posts nothing, and a new confirm of a posted finding is refused", async () => {
  const run = await lastRun();
  const before = posted.length;
  const req = {
    runId: run.id,
    findingIds: ["constructor"],
    confirmId: "confirm-a1",
  };
  const first = (await svc.getReview(ID)).posts.find(
    (p) => p.confirmId === "confirm-a1",
  );
  const retry = await svc.postFindings(ID, req);
  assert.equal(retry.id, first?.id);
  await assert.rejects(
    svc.postFindings(ID, { ...req, confirmId: "confirm-d4" }),
    { code: "already-posted" },
  );
  assert.equal(posted.length, before);
});

test("approve is refused on a run that did not finish", async () => {
  const run = await lastRun();
  const before = posted.length;
  for (const status of ["running", "waiting", "capped", "failed"] as const) {
    await store.writeReviewRun(ID, { ...run, status });
    await assert.rejects(
      svc.postFindings(ID, {
        runId: run.id,
        findingIds: [],
        event: "APPROVE",
        confirmId: `c-unfinished-${status}`,
      }),
      {
        code: "run-not-finished",
        details: {
          message:
            "The review did not finish. Run it again before you approve.",
        },
      },
      status,
    );
  }
  await store.writeReviewRun(ID, run);
  assert.equal(posted.length, before);
});

test("approve posts an APPROVE review with no finding once per run, and refuses an empty COMMENT and your own pull request", async () => {
  const run = await lastRun();
  const before = posted.length;
  await assert.rejects(
    svc.postFindings(ID, {
      runId: run.id,
      findingIds: [],
      confirmId: "c-empty",
    }),
    { code: "empty-review" },
  );
  const approval = await svc.postFindings(ID, {
    runId: run.id,
    findingIds: [],
    event: "APPROVE",
    confirmId: "c-approve",
  });
  assert.equal(approval.event, "APPROVE");
  assert.deepEqual(posted.at(-1), {
    commit_id: SHA,
    event: "APPROVE",
    body: "",
    comments: [],
  });
  await assert.rejects(
    svc.postFindings(ID, {
      runId: run.id,
      findingIds: [],
      event: "APPROVE",
      confirmId: "c-approve-2",
    }),
    { code: "already-approved" },
  );
  const session = await svc.getReview(ID);
  await store.writeReviewSession({ ...session, isMine: true });
  await assert.rejects(
    svc.postFindings(ID, {
      runId: run.id,
      findingIds: [],
      event: "APPROVE",
      confirmId: "c-approve-3",
    }),
    { code: "approve-own" },
  );
  await store.writeReviewSession({ ...session, isMine: false });
  assert.equal(posted.length, before + 1);
});

test("a decision moves a finding out of its other list, and the codes come from the diff", async () => {
  const run = await lastRun();
  const decide = (
    findingIds: string[],
    decision: "keep" | "dismiss" | "none",
  ) => svc.decideFindings(ID, run.id, { findingIds, decision });
  await decide(["f1", "f2"], "keep");
  let now = (await svc.getReview(ID)).runs.at(-1);
  assert.deepEqual([now?.kept, now?.dismissed], [["f1", "f2"], []]);
  await svc.dismissFinding(ID, run.id, "f2", true);
  now = (await svc.getReview(ID)).runs.at(-1);
  assert.deepEqual([now?.kept, now?.dismissed], [["f1"], ["f2"]]);
  await decide(["f1", "f2"], "none");
  now = (await svc.getReview(ID)).runs.at(-1);
  assert.deepEqual([now?.kept, now?.dismissed], [[], []]);
  await assert.rejects(decide(["nope"], "keep"), { code: "unknown-finding" });
  await svc.dismissFinding(ID, run.id, "f2", true);
  await svc.editFindingComment(ID, run.id, "f2", "Own text");
  now = (await svc.getReview(ID)).runs.at(-1);
  assert.deepEqual([now?.kept, now?.dismissed], [["f2"], []]);
  await decide(["f2"], "none");

  const codes = await svc.findingCodes(ID, run.id);
  assert.equal(codes.headMatches, true);
  assert.deepEqual(codes.codes.f1, {
    kind: "hunk",
    path: "src/a.ts",
    line: 2,
    hunk: { oldStart: 1, newStart: 1, lines: [" a", "+b", " c"] },
    truncated: false,
  });
  assert.deepEqual(codes.codes.f2, { kind: "outside-diff" });
  pr = { ...pr, headSha: NEW_SHA };
  const moved = await svc.findingCodes(ID, run.id);
  pr = { ...pr, headSha: SHA };
  assert.equal(moved.headMatches, false);
  assert.deepEqual(moved.codes.f1, { kind: "unknown" });
});

test("the post preview on a moved head names the GitHub head, not the run head", async () => {
  const run = await lastRun();
  pr = { ...pr, headSha: NEW_SHA };
  const preview = await svc
    .previewPost(ID, { runId: run.id, findingIds: ["f1"] })
    .finally(() => {
      pr = { ...pr, headSha: SHA };
    });
  assert.equal(run.headSha, SHA);
  assert.equal(preview.headMatches, false);
  assert.equal(preview.headSha, NEW_SHA);
});

test("run again moves to the new head, opens a new run and names the previous findings", async () => {
  const previous = await lastRun();
  busy = true;
  await assert.rejects(svc.runAgain(ID), { code: "turn-running" });
  busy = false;
  assert.equal((await svc.getReview(ID)).runs.length, 1);
  const session = await svc.runAgain(ID);
  const run = session.runs.at(-1)!;
  assert.notEqual(run.id, previous.id);
  assert.equal(run.previousRunId, previous.id);
  assert.equal(run.headSha, NEW_SHA);
  assert.equal(run.status, "running");
  assert.equal(session.runs.length, 2);
  const text = sent.at(-1)!;
  assert.ok(text.includes(`Previous head commit: ${SHA}`));
  assert.ok(text.includes(previous.findingsPath));
  assert.ok(text.includes(run.findingsPath));
  await assert.rejects(svc.runAgain(ID), { code: "run-in-progress" });
});

test("run again marks the new run failed when the send fails", async () => {
  const send = tools.sendStream;
  const done = await lastRun();
  fs.writeFileSync(done.findingsPath, findings({ headSha: NEW_SHA }));
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  tools.sendStream = () => Promise.reject(new Error("stream gone"));
  await assert.rejects(svc.runAgain(ID), /stream gone/);
  tools.sendStream = send;
  const failed = await lastRun();
  assert.equal(failed.status, "failed");
  assert.match(failed.error ?? "", /stream gone/);
  assert.equal((await svc.runAgain(ID)).runs.at(-1)?.status, "running");
});

test("run again marks the new run failed when GitHub refuses the review comments read", async () => {
  const comments = tools.reviewComments;
  const done = await lastRun();
  fs.writeFileSync(done.findingsPath, findings({ headSha: NEW_SHA }));
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  tools.reviewComments = () => Promise.reject(new Error("github 502"));
  await assert.rejects(svc.runAgain(ID), /github 502/);
  tools.reviewComments = comments;
  const failed = await lastRun();
  assert.equal(failed.status, "failed");
  assert.match(failed.error ?? "", /github 502/);
  assert.equal((await svc.runAgain(ID)).runs.at(-1)?.status, "running");
});

test("raise cap and recheck wait for the run lock of Run again", async () => {
  const run = await lastRun();
  const again = svc.runAgain(ID).catch(() => null);
  const cap = svc.setCap(ID, 50);
  const recheck = svc.recheckFinding(ID, run.id, "f1");
  await assert.rejects(cap, { code: "run-in-progress" });
  await assert.rejects(recheck, { code: "run-in-progress" });
  await again;
});

test("the tick fails a running run whose claude child is gone, so run again works", async () => {
  alive = false;
  await svc.prReviewTick(false);
  alive = true;
  const failed = await lastRun();
  assert.equal(failed.status, "failed");
  assert.match(failed.error ?? "", /Claude stopped before this run finished/);
  assert.equal((await svc.getReview(ID)).state, "live");
  assert.equal((await svc.runAgain(ID)).runs.at(-1)?.status, "running");
});

test("a review that runs in tmux moves to the chat on recheck and keeps its run cost", async () => {
  const session = await svc.getReview(ID);
  const run = session.runs.at(-1)!;
  fs.writeFileSync(
    run.findingsPath,
    findings({ headSha: NEW_SHA, status: "running" }),
  );
  await waitFor(
    async () => (await lastRun()).findings.length === 2,
    3000,
    "findings",
  );
  await store.writeReviewSession({
    ...session,
    runtime: undefined,
    tmuxSession: "dsp-pr-acme-api-12",
  });
  await store.writeReviewRun(ID, { ...(await lastRun()), costUsd: 1.5 });
  await svc.recheckFinding(ID, run.id, "f1");
  assert.ok(killed.includes("dsp-pr-acme-api-12"));
  const moved = await svc.getReview(ID);
  assert.equal(moved.runtime, "stream");
  assert.equal(moved.tmuxSession, undefined);
  assert.equal(moved.cost, 0);
  assert.equal(moved.runs.at(-1)?.costAtStartUsd, -1.5);
  const text = sent.at(-1)!;
  assert.ok(
    text.startsWith(
      `This review continues from an earlier session. Its findings are in ${run.findingsPath}.`,
    ),
  );
  assert.ok(text.includes("Read the code of finding f1"));
});

test("a merged PR stops the session, removes its worktree and resolves its list row", async () => {
  pr = { ...pr, state: "merged" };
  resolved.length = 0;
  await svc.prReviewTick(true);
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "merged");
  assert.equal(session.runs.at(-1)?.status, "stopped");
  assert.ok(streamStops.includes(`review:${ID}`));
  assert.deepEqual(removed, [path.join(root, "pr-acme-api-12")]);
  assert.deepEqual(resolved, ["acme/api#12 merged"]);
  pr = { ...pr, state: "open" };
  await assert.rejects(svc.runAgain(ID), {
    code: "pr-not-open",
    details: { message: "The pull request is merged." },
  });
  await assert.rejects(svc.recheckFinding(ID, session.runs.at(-1)!.id, "f1"), {
    code: "pr-not-open",
  });
});

const liveAgain = async (status: string) => {
  await svc.startReview(start);
  await waitFor(
    async () => (await svc.getReview(ID)).state === "live",
    3000,
    "live",
  );
  fs.writeFileSync((await lastRun()).findingsPath, findings({ status }));
  await waitFor(
    async () => (await lastRun()).findings.length === 2,
    3000,
    "findings",
  );
};

test("run again and recheck read the PR state first: a closed PR stops the session, refuses with pr-not-open and resolves its list row", async () => {
  await liveAgain("done");
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  pr = { ...pr, state: "closed" };
  resolved.length = 0;
  const runs = (await svc.getReview(ID)).runs.length;
  await assert.rejects(svc.runAgain(ID), { code: "pr-not-open" });
  let session = await svc.getReview(ID);
  assert.equal(session.runs.length, runs, "no new run");
  assert.equal(session.stoppedReason, "closed");
  assert.deepEqual(resolved, ["acme/api#12 closed"]);
  pr = { ...pr, state: "open" };

  await liveAgain("running");
  const count = sent.length;
  pr = { ...pr, state: "merged" };
  await assert.rejects(svc.recheckFinding(ID, (await lastRun()).id, "f1"), {
    code: "pr-not-open",
  });
  session = await svc.getReview(ID);
  assert.equal(session.stoppedReason, "merged");
  assert.equal(sent.length, count, "nothing reached the chat");

  resolved.length = 0;
  const before = posted.length;
  await assert.rejects(
    svc.postFindings(ID, { runId: (await lastRun()).id, findingIds: ["f1"] }),
    { code: "pr-not-open" },
  );
  assert.equal(posted.length, before, "nothing reached GitHub");
  assert.deepEqual(resolved, ["acme/api#12 merged"]);
  pr = { ...pr, state: "open" };

  await liveAgain("done");
  pr = { ...pr, state: "closed" };
  await assert.rejects(
    svc.postFindings(ID, { runId: (await lastRun()).id, findingIds: ["f1"] }),
    { code: "pr-not-open" },
  );
  session = await svc.getReview(ID);
  assert.equal(session.state, "stopped", "a post refusal stops the spend");
  assert.equal(session.stoppedReason, "closed");
  assert.equal(posted.length, before, "nothing reached GitHub");
  pr = { ...pr, state: "open" };
});

test("at boot a live stream review keeps running and fails the run its turn lost", async () => {
  await svc.startReview(start);
  await waitFor(
    async () => (await svc.getReview(ID)).state === "live",
    3000,
    "live",
  );
  alive = false;
  await svc.resumeReviewsAtBoot();
  alive = true;
  const session = await svc.getReview(ID);
  assert.equal(session.state, "live");
  assert.equal(session.runs.at(-1)?.status, "failed");
});

test("at boot a tmux review whose tmux is gone becomes stopped with reason lost", async () => {
  await store.writeReviewSession({
    ...(await svc.getReview(ID)),
    runtime: undefined,
    tmuxSession: "dsp-pr-acme-api-12",
  });
  live = false;
  await svc.resumeReviewsAtBoot();
  live = true;
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "lost");
  assert.equal(ttydKilled.at(-1), "dsp-pr-acme-api-12");
});

test("the PR check removes the worktree a stopped session left once the PR merged", async () => {
  const worktree = path.join(root, "pr-acme-api-12");
  removed.length = 0;
  await svc.prReviewTick(true);
  fs.mkdirSync(worktree, { recursive: true });
  await svc.prReviewTick(true);
  pr = { ...pr, state: "merged" };
  await svc.prReviewTick(false);
  assert.deepEqual(removed, []);
  await svc.prReviewTick(true);
  assert.deepEqual(removed, [worktree]);
  pr = { ...pr, state: "open" };
  fs.rmSync(worktree, { recursive: true });
});

test("the PR check stores a new head on a stopped session, so its row leaves Decide and post", async () => {
  const worktree = path.join(root, "pr-acme-api-12");
  const moved = "c".repeat(40);
  fs.mkdirSync(worktree, { recursive: true });
  pr = { ...pr, headSha: moved };
  await svc.prReviewTick(true);
  pr = { ...pr, headSha: SHA };
  fs.rmSync(worktree, { recursive: true });
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.latestHeadSha, moved);
});

test("a live review stops at once with the reason when the server learns its PR closed or merged", async () => {
  await liveAgain("running");
  pr = { ...pr, state: "closed" };
  await svc.checkLiveReviews();
  let session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "closed");
  assert.equal(session.runs.at(-1)?.status, "stopped");
  pr = { ...pr, state: "open" };

  await liveAgain("running");
  await svc.settleReviewOnPrState("acme", "api", 12, "open");
  assert.equal((await svc.getReview(ID)).state, "live");
  await svc.settleReviewOnPrState("acme", "api", 12, "merged");
  session = await svc.getReview(ID);
  assert.equal(session.stoppedReason, "merged");
  await svc.settleReviewOnPrState("acme", "api", 12, "closed");
  assert.equal((await svc.getReview(ID)).stoppedReason, "merged");
  await svc.settleReviewOnPrState("acme", "api", 999, "closed");
});

test("a stop during the launch build starts no stream and sends no kickoff", async () => {
  const launchTool = tools.launch;
  let built = false;
  tools.launch = async () => {
    await svc.stopReview(ID, "user");
    built = true;
    return fakeLaunch;
  };
  await svc.startReview(start);
  await waitFor(() => Promise.resolve(built), 3000, "launch built");
  await new Promise((resolve) => setTimeout(resolve, 100));
  tools.launch = launchTool;
  assert.deepEqual(sent, []);
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "user");
  assert.equal(session.runs.at(-1)?.status, "stopped");
});

test("start refuses an owner, repo or number outside the accepted format with a typed 400", async () => {
  for (const bad of [
    { ...start, owner: "../x" },
    { ...start, repo: ".." },
    { ...start, number: 0 },
  ]) {
    await assert.rejects(svc.startReview(bad), {
      status: 400,
      code: "invalid-pull-request",
    });
  }
});

test("stopping the watch of an id with no watch does nothing", () => {
  assert.equal(svc.stopRunWatch("acme__api__999"), undefined);
  assert.equal(svc.stopRunWatch("../x"), undefined);
});

test("stopReview closes the findings watch of its own session only", async () => {
  const ID2 = "acme__api__13";
  await svc.startReview(start);
  await svc.startReview({ ...start, number: 13 });
  await waitFor(
    async () =>
      (await svc.getReview(ID)).state === "live" &&
      (await svc.getReview(ID2)).state === "live",
    3000,
    "both live",
  );
  await svc.stopReview(ID, "user");
  const stopped = (await svc.getReview(ID)).runs.at(-1)!;
  const other = (await svc.getReview(ID2)).runs.at(-1)!;
  fs.writeFileSync(stopped.findingsPath, findings());
  fs.writeFileSync(other.findingsPath, findings());
  await waitFor(
    async () => (await svc.getReview(ID2)).runs.at(-1)!.findings.length === 2,
    3000,
    "other session read",
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual((await svc.getReview(ID)).runs.at(-1)!.findings, []);
  await svc.stopReview(ID2, "user");
});

const startLive = async (number: number) => {
  const id = `acme__api__${number}`;
  await svc.startReview({ ...start, number });
  await waitFor(
    async () => (await svc.getReview(id)).runs.at(-1)?.status === "running",
    3000,
    "running",
  );
  return id;
};

test("a stop keeps a run that finished while the stop ran", async () => {
  const id = await startLive(14);
  const find = doneStopTools.find;
  doneStopTools.find = async () => {
    const run = (await svc.getReview(id)).runs.at(-1)!;
    await store.writeReviewRun(id, { ...run, status: "done" });
    return [];
  };
  try {
    await svc.stopReview(id, "user");
  } finally {
    doneStopTools.find = find;
  }
  const session = await svc.getReview(id);
  assert.equal(session.state, "stopped");
  assert.equal(session.runs.at(-1)?.status, "done");
});

test("stops of one review at the same time stop once, and a merged or closed stop after a user stop records why", async () => {
  const id = await startLive(15);
  const stops = streamStops.length;
  const [merged, user] = await Promise.all([
    svc.stopReview(id, "merged"),
    svc.stopReview(id, "user"),
  ]);
  assert.equal(merged.stoppedReason, "merged");
  assert.equal(user.stoppedReason, "merged");
  assert.equal(streamStops.length - stops, 1);

  await startLive(15);
  removed.length = 0;
  await Promise.all([
    svc.stopReview(id, "user"),
    svc.stopReview(id, "closed"),
  ]);
  assert.equal((await svc.getReview(id)).stoppedReason, "closed");
  assert.equal(removed.length, 1);
});

test("a turn end does not make the run waiting when a new turn started during its findings read", async () => {
  const id = await startLive(16);
  const key = `review:${id}`;
  const port = svc.reviewStreamPort;
  const status = async () => (await svc.getReview(id)).runs.at(-1)?.status;
  const end = port.setState(id, key, "idle");
  busy = true;
  await Promise.all([end, port.setState(id, key, "working")]);
  busy = false;
  assert.equal(await status(), "running");
  await port.setState(id, key, "idle");
  assert.equal(await status(), "waiting");
  await port.setState(id, key, "working");
  assert.equal(await status(), "running");
  await svc.stopReview(id, "user");
});

test("an exit after a clean turn end keeps the run, and an exit in a turn fails it", async () => {
  const id = await startLive(17);
  const key = `review:${id}`;
  const status = async () => (await svc.getReview(id)).runs.at(-1)?.status;
  await svc.reviewStreamPort.exited!(id, key, false);
  assert.equal(await status(), "running");
  await svc.reviewStreamPort.exited!(id, key, true);
  assert.equal(await status(), "failed");
  await svc.stopReview(id, "user");
});
