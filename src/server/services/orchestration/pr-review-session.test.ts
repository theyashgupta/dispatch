import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { ReviewPayload } from "../../../shared/pr-review-payload.js";
import { MODEL_VALUE } from "../../../shared/session-model.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { installReviewProcessGuard } from "../../test-support/review-process-guard.js";

const env = isolateEnv();
installReviewProcessGuard(env, () => env.cleanup());
const svc = await import("./pr-review-session.js");
const { doneStopTools } = await import("./done-stop.js");
const store = await import("../../store/review.store.js");
const { prReviewTools: tools, reviewLaunch } = svc;

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const BASE_SHA = "c".repeat(40);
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
  base: "main",
};
const sent: string[] = [];
const gitCalls: string[] = [];
let fetchBaseFails = false;
let localRefs = new Set(["refs/remotes/origin/main", "refs/heads/main"]);
const streamStops: string[] = [];
const posted: ReviewPayload[] = [];
const killed: string[] = [];
const ttydKilled: string[] = [];
const removed: string[] = [];
const removedFrom: string[] = [];
const removedExtras: string[] = [];
const detached: string[] = [];
let detachFails = false;
const resolved: string[] = [];
let launchInput: Parameters<typeof tools.launch>[0] | undefined;
let live = true;
let alive = true;
let busy = false;
const fakeLaunch = { argv: ["claude"], env: {}, cwd: "/" };
const API_CLONE = {
  path: "/repo/api",
  boardKey: DEFAULT_BOARD_KEY,
  workspaceRoot: root,
};
let clones: Record<
  string,
  { path: string; boardKey: string; workspaceRoot: string | null }[]
> = { "acme/api": [API_CLONE] };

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
  findClones: (repo: string) =>
    Promise.resolve(clones[repo.toLowerCase()] ?? []),
  waitForMemory: () => Promise.resolve({ ok: true }),
  assertSandboxAvailable: () => {},
  fetchBase: (_repo: string, base: string) => {
    gitCalls.push(`fetch base ${base}`);
    return fetchBaseFails
      ? Promise.reject(new Error("fetch failed"))
      : Promise.resolve();
  },
  boardRepos: () =>
    Promise.resolve(
      ["/repo/api", "/repo/web", "/repo/lib", "/other/web"].map((p) => ({
        path: p,
        boardKey: DEFAULT_BOARD_KEY,
        workspaceRoot: root,
      })),
    ),
  gitCommonDir: (dir: string) => Promise.resolve(`${dir}/.git`),
  addContextWorktree: (repo: string, worktree: string, ref: string) => {
    detached.push(`${repo} ${worktree} ${ref}`);
    return detachFails
      ? Promise.reject(new Error("worktree add failed"))
      : Promise.resolve();
  },
  removeContextWorktrees: (session: {
    extraWorktrees?: { worktreePath: string }[];
  }) => {
    removedExtras.push(
      ...(session.extraWorktrees ?? []).map((e) => e.worktreePath),
    );
    return Promise.resolve();
  },
  revParseVerify: (_repo: string, ref: string) =>
    Promise.resolve(localRefs.has(ref)),
  mergeBase: (_dir: string, ref: string) => {
    gitCalls.push(`merge-base ${ref}`);
    return Promise.resolve(BASE_SHA);
  },
  prepareWorktree: () => {
    gitCalls.push("fetch head");
    return Promise.resolve(SHA);
  },
  updateWorktree: () => {
    gitCalls.push("fetch head");
    return Promise.resolve(NEW_SHA);
  },
  removeWorktree: ({
    repoPath,
    worktreePath,
    extraWorktrees,
  }: {
    repoPath: string;
    worktreePath: string;
    extraWorktrees?: { worktreePath: string }[];
  }) => {
    removed.push(worktreePath);
    removedFrom.push(repoPath);
    removedExtras.push(...(extraWorktrees ?? []).map((e) => e.worktreePath));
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

test("the account default model launches with the effort and no model flag", () => {
  const launch = reviewLaunch({
    claudePath: "/bin/claude",
    claudeArgs: ["--model", "sonnet"],
    model: "default",
    effort: "low",
    ghConfigDir: path.join(env.root, "gh-empty"),
  });
  const claude = launch.argv.indexOf("/bin/claude");
  assert.deepEqual(launch.argv.slice(claude + 1, claude + 3), [
    "--effort",
    "low",
  ]);
  assert.ok(!launch.argv.includes("--model"));
});

test("a review refuses an unregistered account before starting a stream", async () => {
  for (const accountId of ["22222222-2222-4222-8222-222222222222", "codex"]) {
    await assert.rejects(svc.startReview({ ...start, accountId }), {
      code: "account-unknown",
    });
  }
  assert.equal(launchInput, undefined);
  assert.deepEqual(await svc.listReviews(), []);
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
  gitCalls.length = 0;
  const session = await svc.startReview(start);
  assert.equal(session.provider, "claude");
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
    provider: "claude",
    reviewId: ID,
    cwd: path.join(root, "pr-acme-api-12"),
    model: "claude-opus-5-5",
    effort: "high",
    resumeId: undefined,
    budgetUsd: 3,
    contextDirs: [],
    accountId: "default",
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
    "Base branch: main (ref origin/main)",
    `Merge base: ${BASE_SHA}`,
    `git diff ${BASE_SHA}..HEAD`,
  ]) {
    assert.ok(kickoff.includes(part), part);
  }
  assert.deepEqual(gitCalls, [
    "fetch base main",
    "fetch head",
    "merge-base refs/remotes/origin/main",
  ]);
  assert.deepEqual(
    [run.baseRef, run.mergeBase, run.warnings],
    ["origin/main", BASE_SHA, []],
  );
  const context = JSON.parse(
    fs.readFileSync(
      path.join(path.dirname(run.findingsPath), "context.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
  assert.deepEqual(context.reviewComments, [{ author: "x", body: "old note" }]);
  assert.equal(context.isMine, false);
  assert.deepEqual(
    [context.base, context.baseRef, context.mergeBase, context.warnings],
    ["main", "origin/main", BASE_SHA, []],
  );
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
  gitCalls.length = 0;
  pr = { ...pr, base: "release/2" };
  localRefs.add("refs/remotes/origin/release/2");
  await svc.reviewStreamPort.setModelChoice(ID, "review:" + ID, {
    model: start.model,
    effort: "high",
  });
  const picks = {
    model: "claude-sonnet-5-5",
    effort: "low",
    accountId: "default",
  };
  const beforePick = await store.readReviewSession(ID);
  for (const rerun of [svc.runAgain, svc.reReview]) {
    await assert.rejects(
      rerun(ID, { accountId: "22222222-2222-4222-8222-222222222222" }),
      { code: "account-unknown", status: 400 },
    );
    assert.deepEqual(await store.readReviewSession(ID), beforePick);
  }
  const session = await svc.runAgain(ID, picks);
  await svc.reviewStreamPort.launch(ID, "review:" + ID, undefined);
  assert.equal(launchInput?.model, picks.model);
  assert.equal(launchInput?.effort, picks.effort);
  assert.equal(session.modelChoice, undefined);
  pr = { ...pr, base: "main" };
  assert.deepEqual(gitCalls, [
    "fetch base release/2",
    "fetch head",
    "merge-base refs/remotes/origin/release/2",
  ]);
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
  assert.equal(
    run.baseRef,
    "origin/release/2",
    "a retargeted PR moves the base",
  );
  assert.ok(text.includes("Base branch: release/2 (ref origin/release/2)"));
  assert.ok(text.includes(`git diff ${BASE_SHA}..HEAD`));
  const stored = await store.readReviewSession(ID);
  await assert.rejects(svc.runAgain(ID, { effort: "low" }), {
    code: "run-in-progress",
  });
  assert.deepEqual(await store.readReviewSession(ID), stored);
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

test("a closed PR leaves a refused rerun unchanged and stops a recheck", async () => {
  await liveAgain("done");
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  pr = { ...pr, state: "closed" };
  resolved.length = 0;
  const stored = await store.readReviewSession(ID);
  await assert.rejects(svc.runAgain(ID, { model: "claude-sonnet-5-5" }), {
    code: "pr-not-open",
  });
  assert.deepEqual(await store.readReviewSession(ID), stored);
  assert.deepEqual(resolved, []);
  await svc.stopReview(ID, "user");
  pr = { ...pr, state: "open" };

  await liveAgain("running");
  const count = sent.length;
  pr = { ...pr, state: "merged" };
  await assert.rejects(svc.recheckFinding(ID, (await lastRun()).id, "f1"), {
    code: "pr-not-open",
  });
  let session = await svc.getReview(ID);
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

test("BT-ADV-26: at boot the transcript cost of the turn a restart lost is added to the run once, the session cost stays and the run fails, not capped", async () => {
  const sid = "44444444-4444-4444-8444-444444444444";
  await svc.runAgain(ID);
  await store.writeReviewSession({
    ...(await svc.getReview(ID)),
    claudeSessionId: sid,
  });
  await svc.reviewStreamPort.addCost(ID, `review:${ID}`, 0.5);
  const counted = await svc.getReview(ID);
  const sessionCost = counted.cost;
  assert.ok(
    Number.isFinite(Date.parse(counted.costCountedAt ?? "")),
    "addCost stores the counted marker",
  );
  const marker = Date.parse(counted.runs.at(-1)!.startedAt) + 10;
  const at = (ms: number) => new Date(marker + ms).toISOString();
  await store.writeReviewSession({ ...counted, costCountedAt: at(0) });
  const line = (ms: number, id: string, usage: Record<string, number>) =>
    JSON.stringify({
      type: "assistant",
      timestamp: at(ms),
      message: { id, model: "claude-opus-5-5", usage },
    });
  let cwd = counted.worktreePath;
  try {
    cwd = fs.realpathSync(cwd);
  } catch {}
  const dir = path.join(
    store.insideReviews(ID, "claude-config"),
    "projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${sid}.jsonl`),
    [
      line(-5, "msg_counted", { output_tokens: 1_000_000 }),
      line(5, "msg_a", { input_tokens: 3, output_tokens: 10 }),
      line(6, "msg_a", { input_tokens: 3, output_tokens: 100_000 }),
      line(7, "msg_b", {
        input_tokens: 1000,
        cache_creation_input_tokens: 2000,
        cache_read_input_tokens: 10_000,
      }),
      "",
    ].join("\n"),
  );
  const lost = (3 + 100_000 * 5 + 1000 + 2000 * 2 + 10_000 * 0.1) * 5e-6;
  while (Date.now() <= marker + 7) await new Promise((r) => setTimeout(r, 5));
  const stops = streamStops.length;

  alive = false;
  await svc.resumeReviewsAtBoot();
  const once = await svc.getReview(ID);
  const run = once.runs.at(-1)!;
  assert.ok(Math.abs(run.costUsd - (0.5 + lost)) < 1e-9, String(run.costUsd));
  assert.ok(run.costUsd > run.capUsd, "the recount passes the cap");
  assert.equal(once.cost, sessionCost);
  assert.equal(run.status, "failed");
  assert.equal(streamStops.length, stops, "no cap stop");
  assert.ok(Date.parse(once.costCountedAt ?? "") > marker);

  await store.writeReviewRun(ID, { ...run, status: "running" });
  await svc.resumeReviewsAtBoot();
  alive = true;
  const twice = (await svc.getReview(ID)).runs.at(-1)!;
  assert.ok(Math.abs(twice.costUsd - run.costUsd) < 1e-9, "counted once");
  assert.equal(twice.status, "failed");
  assert.equal((await svc.getReview(ID)).cost, sessionCost);
});

test("BT-ADV-26: at boot a run waiting on a question gets the cost of its lost turn after the marker and stays waiting", async () => {
  const session = await svc.getReview(ID);
  const run = { ...session.runs.at(-1)!, status: "waiting" as const };
  await store.writeReviewRun(ID, run);
  const marker = Date.now();
  await store.writeReviewSession({
    ...session,
    costCountedAt: new Date(marker).toISOString(),
  });
  let cwd = session.worktreePath;
  try {
    cwd = fs.realpathSync(cwd);
  } catch {}
  const file = path.join(
    store.insideReviews(ID, "claude-config"),
    "projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
    `${session.claudeSessionId}.jsonl`,
  );
  fs.appendFileSync(
    file,
    JSON.stringify({
      type: "assistant",
      timestamp: new Date(marker + 2).toISOString(),
      message: {
        id: "msg_question",
        model: "claude-haiku-5-5",
        usage: { output_tokens: 1000 },
      },
    }) + "\n",
  );
  while (Date.now() <= marker + 2) await new Promise((r) => setTimeout(r, 5));
  alive = false;
  await svc.resumeReviewsAtBoot();
  alive = true;
  const after = (await svc.getReview(ID)).runs.at(-1)!;
  assert.ok(Math.abs(after.costUsd - (run.costUsd + 0.0025)) < 1e-9);
  assert.equal(after.status, "waiting");
  assert.equal((await svc.getReview(ID)).cost, session.cost);
});

function reviewTranscriptDir(worktreePath: string): string {
  let cwd = worktreePath;
  try {
    cwd = fs.realpathSync(cwd);
  } catch {}
  return path.join(
    store.insideReviews(ID, "claude-config"),
    "projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
  );
}

/** One haiku assistant transcript line with raw usage JSON, so a test can write 1e400. */
function haikuLine(at: number, id: string, usageJson: string): string {
  return `{"type":"assistant","timestamp":"${new Date(at).toISOString()}","message":{"id":"${id}","model":"claude-haiku-5-5","usage":${usageJson}}}`;
}

async function lostTurnSetup(
  claudeSessionId: string,
  costCountedAt: string | undefined,
): Promise<{ run: Awaited<ReturnType<typeof lastRun>>; dir: string }> {
  const session = await svc.getReview(ID);
  const run = { ...session.runs.at(-1)!, status: "running" as const };
  await store.writeReviewRun(ID, run);
  await store.writeReviewSession({
    ...session,
    claudeSessionId,
    costCountedAt,
    cost: 0.5,
  });
  const dir = reviewTranscriptDir(session.worktreePath);
  fs.mkdirSync(dir, { recursive: true });
  return { run, dir };
}

test("BT-ADV-26: the recount counts only the turn after the last real user prompt, skips a message with bad usage and adds subagent usage", async () => {
  const sid = "55555555-5555-4555-8555-555555555555";
  const { run, dir } = await lostTurnSetup(sid, undefined);
  const t = Date.now();
  const user = (at: number, content: unknown) =>
    JSON.stringify({
      type: "user",
      timestamp: new Date(at).toISOString(),
      message: { role: "user", content },
    });
  fs.writeFileSync(
    path.join(dir, `${sid}.jsonl`),
    [
      user(t + 1, "first prompt"),
      haikuLine(t + 2, "msg_counted", '{"output_tokens":1000000}'),
      user(t + 3, [{ type: "text", text: "second prompt" }]),
      haikuLine(t + 4, "msg_new", '{"output_tokens":1000}'),
      user(t + 5, [{ type: "tool_result", tool_use_id: "x", content: "ok" }]),
      haikuLine(t + 6, "msg_new2", '{"output_tokens":2000}'),
      haikuLine(t + 7, "msg_negative", '{"output_tokens":-5000000}'),
      haikuLine(t + 7, "msg_huge", '{"output_tokens":1e400}'),
      haikuLine(t + 7, "msg_text", '{"output_tokens":"9"}'),
      haikuLine(t + 86_400_000, "msg_future", '{"output_tokens":1000}'),
      "",
    ].join("\n"),
  );
  const subagents = path.join(dir, sid, "subagents");
  fs.mkdirSync(subagents, { recursive: true });
  fs.writeFileSync(
    path.join(subagents, "agent-a1.jsonl"),
    haikuLine(t + 6, "msg_sub", '{"output_tokens":4000}') + "\n",
  );
  const planted = path.join(env.root, "planted.jsonl");
  fs.writeFileSync(
    planted,
    haikuLine(t + 6, "msg_planted", '{"output_tokens":1000000}') + "\n",
  );
  fs.symlinkSync(planted, path.join(subagents, "agent-link.jsonl"));
  while (Date.now() <= t + 7) await new Promise((r) => setTimeout(r, 5));

  alive = false;
  await svc.resumeReviewsAtBoot();
  alive = true;
  const after = (await svc.getReview(ID)).runs.at(-1)!;
  const turn = (1000 + 2000 + 4000) * 2.5e-6;
  assert.ok(
    Math.abs(after.costUsd - (run.costUsd + turn)) < 1e-9,
    String(after.costUsd),
  );
  assert.equal((await svc.getReview(ID)).cost, 0.5);
});

test("the recount adds the Fable 5.2 transcript cost to the review run", async () => {
  const sid = "52525252-5252-4252-8252-525252525252";
  const marker = new Date(Date.now() - 1000).toISOString();
  const { run, dir } = await lostTurnSetup(sid, marker);
  fs.writeFileSync(
    path.join(dir, `${sid}.jsonl`),
    JSON.stringify({
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: {
        id: "msg_fable",
        model: "claude-fable-5-2",
        usage: { input_tokens: 1000, output_tokens: 2000 },
      },
    }) + "\n",
  );

  alive = false;
  await svc.resumeReviewsAtBoot();
  alive = true;
  const after = await lastRun();
  const turn = (1000 * 8 + 2000 * 40) / 1_000_000;
  assert.ok(Math.abs(after.costUsd - (run.costUsd + turn)) < 1e-9);
});

test("BT-ADV-26: a missing transcript adds no cost and leaves the counted marker where it was", async () => {
  const marker = new Date(Date.now() - 1000).toISOString();
  const { run } = await lostTurnSetup(
    "66666666-6666-4666-8666-666666666666",
    marker,
  );
  alive = false;
  await svc.resumeReviewsAtBoot();
  alive = true;
  const session = await svc.getReview(ID);
  assert.equal(session.costCountedAt, marker);
  assert.equal(session.runs.at(-1)?.costUsd, run.costUsd);
});

test("BT-ADV-26: the marker is stamped before the run cost, so a failed stamp adds no cost and the next boot counts the turn once", async () => {
  const sid = "77777777-7777-4777-8777-777777777777";
  const t = Date.now();
  const { run, dir } = await lostTurnSetup(
    sid,
    new Date(t - 1000).toISOString(),
  );
  fs.writeFileSync(
    path.join(dir, `${sid}.jsonl`),
    haikuLine(t + 1, "msg_lost", '{"output_tokens":1000}') + "\n",
  );
  while (Date.now() <= t + 1) await new Promise((r) => setTimeout(r, 5));
  const sessionDir = store.insideReviews(ID);
  fs.chmodSync(sessionDir, 0o500);
  alive = false;
  try {
    await svc.resumeReviewsAtBoot();
  } finally {
    fs.chmodSync(sessionDir, 0o700);
  }
  assert.equal(
    (await svc.getReview(ID)).runs.at(-1)?.costUsd,
    run.costUsd,
    "a failed stamp writes no run cost",
  );
  await svc.resumeReviewsAtBoot();
  alive = true;
  const after = (await svc.getReview(ID)).runs.at(-1)!;
  assert.ok(Math.abs(after.costUsd - (run.costUsd + 0.0025)) < 1e-9);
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
  await Promise.all([svc.stopReview(id, "user"), svc.stopReview(id, "closed")]);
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
  await port.setState(id, key, "usage_limit_wait");
  assert.equal(
    (await store.readReviewSession(id))?.runs.at(-1)?.limitedAccountId,
    "default",
  );
  assert.equal(await status(), "waiting");
  await port.setState(id, key, "working");
  assert.equal(
    (await store.readReviewSession(id))?.runs.at(-1)?.limitedAccountId,
    undefined,
  );
  assert.equal(await status(), "running");
  await svc.stopReview(id, "user");
});

test("an exit after a clean turn end keeps the run, and an exit in a turn fails it", async () => {
  const id = await startLive(17);
  const key = `review:${id}`;
  const status = async () => (await svc.getReview(id)).runs.at(-1)?.status;
  await svc.reviewStreamPort.exited!(id, key, false, "exited (code 1)");
  assert.equal(await status(), "running");
  await svc.reviewStreamPort.exited!(id, key, true, "exited (code 1)");
  assert.equal(await status(), "failed");
  await svc.stopReview(id, "user");
});

test("a failed base fetch falls back to origin/<base>, then the local <base>, then no base, with a warning and no failed run", async () => {
  const cases = [
    {
      number: 30,
      refs: ["refs/remotes/origin/main", "refs/heads/main"],
      baseRef: "origin/main",
      warning:
        "git fetch origin main failed, the review compares with the local origin/main.",
    },
    {
      number: 31,
      refs: ["refs/heads/main"],
      baseRef: "main",
      warning:
        "git fetch origin main failed, the review compares with the local main.",
    },
    {
      number: 32,
      refs: [],
      baseRef: null,
      warning:
        "git fetch origin main failed and no local main exists, so the review has no base to compare with.",
    },
  ];
  fetchBaseFails = true;
  const refs = localRefs;
  try {
    for (const c of cases) {
      localRefs = new Set(c.refs);
      gitCalls.length = 0;
      const id = `acme__api__${c.number}`;
      await svc.startReview({ ...start, number: c.number });
      await waitFor(
        async () => (await svc.getReview(id)).state === "live",
        3000,
        "live",
      );
      const run = (await svc.getReview(id)).runs.at(-1)!;
      assert.equal(run.status, "running");
      assert.equal(run.baseRef, c.baseRef);
      assert.equal(run.mergeBase, c.baseRef === null ? null : BASE_SHA);
      assert.deepEqual(run.warnings, [c.warning]);
      assert.ok(sent.at(-1)?.includes(`Warning: ${c.warning}`));
      if (c.baseRef === null) {
        assert.ok(sent.at(-1)?.includes("Merge base: none"));
        assert.ok(!sent.at(-1)?.includes("git diff"));
      }
      assert.equal(gitCalls[0], "fetch base main");
      await svc.stopReview(id, "user");
    }
  } finally {
    fetchBaseFails = false;
    localRefs = refs;
  }
});

test("a base branch name that is not safe never reaches git and leaves a warning", async () => {
  const id = "acme__api__33";
  pr = { ...pr, base: "--upload-pack=x" };
  gitCalls.length = 0;
  try {
    await svc.startReview({ ...start, number: 33 });
    await waitFor(
      async () => (await svc.getReview(id)).state === "live",
      3000,
      "live",
    );
  } finally {
    pr = { ...pr, base: "main" };
  }
  const run = (await svc.getReview(id)).runs.at(-1)!;
  assert.deepEqual(gitCalls, ["fetch head"]);
  assert.equal(run.baseRef, null);
  assert.equal(run.mergeBase, null);
  assert.equal(run.warnings?.length, 1);
  assert.ok(sent.at(-1)?.includes("Base branch: unknown"));
  await svc.stopReview(id, "user");
});

const OTHER_CLONE = {
  path: "/elsewhere/api",
  boardKey: "ACME",
  workspaceRoot: path.join(env.root, "acme-sessions"),
};

test("the clone list selects the only clone, the kept clone of several, and none when several and none is kept", async () => {
  assert.deepEqual(await svc.listClones("acme", "api"), {
    clones: [{ path: "/repo/api", boardKey: DEFAULT_BOARD_KEY }],
    selected: "/repo/api",
  });
  assert.deepEqual(await svc.listClones("acme", "web"), {
    clones: [],
    selected: null,
  });
  clones = { "acme/tool": [API_CLONE, OTHER_CLONE] };
  try {
    assert.equal((await svc.listClones("acme", "tool")).selected, null);
    await assert.rejects(
      svc.startReview({ ...start, repo: "tool", number: 40 }),
      { code: "clone-choice-needed", status: 409 },
    );
    await assert.rejects(
      svc.startReview({
        ...start,
        repo: "tool",
        number: 40,
        clonePath: "/not/a/clone",
      }),
      { code: "unknown-clone", status: 400 },
    );
    const session = await svc.startReview({
      ...start,
      repo: "tool",
      number: 40,
      clonePath: "/elsewhere/api/",
    });
    assert.equal(session.repoPath, "/elsewhere/api");
    assert.equal(
      (await svc.listClones("acme", "tool")).selected,
      "/elsewhere/api",
      "a valid start keeps the folder for the next start",
    );
    assert.equal(
      session.worktreePath,
      path.join(env.root, "acme-sessions", "pr-acme-tool-40"),
    );
    await waitFor(
      async () => (await svc.getReview(session.id)).state === "live",
      3000,
      "live",
    );
    await svc.stopReview(session.id, "user");

    removed.length = 0;
    removedFrom.length = 0;
    const moved = await svc.startReview({
      ...start,
      repo: "tool",
      number: 40,
      clonePath: "/repo/api",
    });
    assert.equal(moved.repoPath, "/repo/api");
    assert.deepEqual(
      removedFrom,
      ["/elsewhere/api"],
      "the old worktree goes from the old clone",
    );
    assert.deepEqual(removed, [
      path.join(env.root, "acme-sessions", "pr-acme-tool-40"),
    ]);
    assert.equal((await svc.listClones("acme", "tool")).selected, "/repo/api");
    await waitFor(
      async () => (await svc.getReview(moved.id)).state === "live",
      3000,
      "live",
    );
    await svc.stopReview(moved.id, "user");
  } finally {
    clones = { "acme/api": [API_CLONE] };
  }
});

test("start refuses a context repository that is not another repository of the clone's board, and a repeated folder name, and keeps no clone choice", async () => {
  for (const [extraRepos, code] of [
    [[{ path: "/elsewhere/web", base: "main" }], "unknown-extra-repo"],
    [[{ path: "/repo/api", base: "main" }], "unknown-extra-repo"],
    [[{ path: "/repo/web", base: "-x" }], "invalid-extra-base"],
    [
      [
        { path: "/repo/web", base: "main" },
        { path: "/other/web", base: "main" },
      ],
      "duplicate-extra-repo",
    ],
  ] as const) {
    const kept = await store.readCloneChoices();
    await assert.rejects(
      svc.startReview({ ...start, number: 50, extraRepos: [...extraRepos] }),
      { code, status: 400 },
    );
    assert.deepEqual(await store.readCloneChoices(), kept);
  }
  const commonDir = tools.gitCommonDir;
  tools.gitCommonDir = (dir: string) =>
    Promise.resolve(dir === "/repo/lib" ? null : `${dir}/.git`);
  try {
    await assert.rejects(
      svc.startReview({
        ...start,
        number: 50,
        extraRepos: [{ path: "/repo/lib", base: "main" }],
      }),
      { code: "unknown-extra-repo", status: 400 },
    );
  } finally {
    tools.gitCommonDir = commonDir;
  }
  assert.equal(await store.readReviewSession("acme__api__50"), null);
});

test("start adds a detached context worktree per extra repository after the review worktree, lists it in the kickoff and the context file, and every removal takes it", async () => {
  const id = "acme__api__51";
  const contextDir = path.join(root, "pr-acme-api-51-context");
  gitCalls.length = 0;
  detached.length = 0;
  localRefs.add("refs/remotes/origin/develop");
  await svc.startReview({
    ...start,
    number: 51,
    extraRepos: [
      { path: "/repo/web", base: "develop" },
      { path: "/repo/lib", base: "gone" },
    ],
  });
  await waitFor(
    async () => (await svc.getReview(id)).state === "live",
    3000,
    "live",
  );
  const session = await svc.getReview(id);
  assert.deepEqual(launchInput?.contextDirs, [
    path.join(contextDir, "web"),
    path.join(contextDir, "lib"),
  ]);
  assert.deepEqual(session.extraWorktrees, [
    {
      repoPath: "/repo/web",
      worktreePath: path.join(contextDir, "web"),
      base: "develop",
      baseRef: "origin/develop",
    },
    {
      repoPath: "/repo/lib",
      worktreePath: path.join(contextDir, "lib"),
      base: "gone",
      baseRef: null,
    },
  ]);
  assert.deepEqual(gitCalls, [
    "fetch base main",
    "fetch head",
    "merge-base refs/remotes/origin/main",
    "fetch base develop",
    "fetch base gone",
  ]);
  assert.deepEqual(detached, [
    `/repo/web ${path.join(contextDir, "web")} refs/remotes/origin/develop`,
    `/repo/lib ${path.join(contextDir, "lib")} HEAD`,
  ]);
  const run = session.runs.at(-1)!;
  assert.deepEqual(run.warnings, [
    "lib: git fetch origin gone gave no origin/gone and no local gone exists, so the review has no base to compare with.",
    "lib: the context worktree shows its current HEAD.",
  ]);
  const kickoff = sent.at(-1)!;
  for (const part of [
    `- ${path.join(contextDir, "web")} (repository /repo/web, ref origin/develop)`,
    `- ${path.join(contextDir, "lib")} (repository /repo/lib, ref its current HEAD)`,
    "1. Work only in the review worktree. Only read the context worktrees, never change them.",
  ]) {
    assert.ok(kickoff.includes(part), part);
  }
  const context = JSON.parse(
    fs.readFileSync(
      path.join(path.dirname(run.findingsPath), "context.json"),
      "utf8",
    ),
  ) as { contextWorktrees: unknown };
  assert.deepEqual(context.contextWorktrees, session.extraWorktrees);

  await svc.stopReview(id, "user");
  removedExtras.length = 0;
  await svc.startReview({ ...start, number: 51 });
  assert.deepEqual(
    removedExtras,
    [path.join(contextDir, "web"), path.join(contextDir, "lib")],
    "a new start removes the context worktrees of the stopped session",
  );
  await waitFor(
    async () => (await svc.getReview(id)).state === "live",
    3000,
    "live",
  );
  assert.equal((await svc.getReview(id)).extraWorktrees, undefined);

  await svc.stopReview(id, "user");
  await svc.startReview({
    ...start,
    number: 51,
    extraRepos: [{ path: "/repo/web", base: "develop" }],
  });
  await waitFor(
    async () => (await svc.getReview(id)).state === "live",
    3000,
    "live",
  );
  removedExtras.length = 0;
  removed.length = 0;
  await svc.stopReview(id, "merged");
  assert.deepEqual(removed, [path.join(root, "pr-acme-api-51")]);
  assert.deepEqual(removedExtras, [path.join(contextDir, "web")]);

  removedExtras.length = 0;
  removed.length = 0;
  fs.mkdirSync(path.join(contextDir, "web"), { recursive: true });
  pr = { ...pr, state: "merged" };
  try {
    await svc.prReviewTick(true);
  } finally {
    pr = { ...pr, state: "open" };
    fs.rmSync(contextDir, { recursive: true });
  }
  assert.ok(
    removedExtras.includes(path.join(contextDir, "web")),
    "the sweep removes a context worktree left after the review worktree is gone",
  );
});

test("run again fetches the base of each context repository again and adds its worktree again at the new ref", async () => {
  const id = "acme__api__53";
  const web = path.join(root, "pr-acme-api-53-context", "web");
  await svc.startReview({
    ...start,
    number: 53,
    extraRepos: [{ path: "/repo/web", base: "develop" }],
  });
  await waitFor(
    async () => (await svc.getReview(id)).state === "live",
    3000,
    "live",
  );
  const first = (await svc.getReview(id)).runs.at(-1)!;
  fs.writeFileSync(first.findingsPath, findings({ headSha: first.headSha }));
  await waitFor(
    async () => (await svc.getReview(id)).runs.at(-1)!.status === "done",
    3000,
    "done",
  );
  const refs = localRefs;
  localRefs = new Set(["refs/remotes/origin/main", "refs/heads/develop"]);
  gitCalls.length = 0;
  detached.length = 0;
  removedExtras.length = 0;
  let session: Awaited<ReturnType<typeof svc.runAgain>>;
  try {
    session = await svc.runAgain(id);
  } finally {
    localRefs = refs;
  }
  assert.deepEqual(removedExtras, [web]);
  assert.ok(gitCalls.includes("fetch base develop"));
  assert.deepEqual(detached, [`/repo/web ${web} refs/heads/develop`]);
  assert.deepEqual(session.extraWorktrees, [
    {
      repoPath: "/repo/web",
      worktreePath: web,
      base: "develop",
      baseRef: "develop",
    },
  ]);
  assert.deepEqual(launchInput?.contextDirs, [web]);
  await svc.stopReview(id, "user");
});

test("a context worktree that git cannot add is removed and left out with a warning, and the run starts", async () => {
  const id = "acme__api__52";
  detachFails = true;
  removedExtras.length = 0;
  try {
    await svc.startReview({
      ...start,
      number: 52,
      extraRepos: [{ path: "/repo/web", base: "main" }],
    });
    await waitFor(
      async () => (await svc.getReview(id)).state === "live",
      3000,
      "live",
    );
  } finally {
    detachFails = false;
  }
  const session = await svc.getReview(id);
  const run = session.runs.at(-1)!;
  assert.equal(run.status, "running");
  assert.deepEqual(session.extraWorktrees, []);
  assert.deepEqual(launchInput?.contextDirs, []);
  assert.ok(
    run.warnings?.includes(
      "web: git could not add the context worktree, so the review runs without it.",
    ),
  );
  assert.deepEqual(removedExtras, [
    path.join(root, "pr-acme-api-52-context", "web"),
  ]);
  await svc.stopReview(id, "user");
});

test("a launch that a stop and a new start replaced ends without a kickoff and leaves the new session alone", async () => {
  const id = "acme__api__54";
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const memory = tools.waitForMemory;
  tools.waitForMemory = async () => {
    tools.waitForMemory = memory;
    await held;
    return { ok: true };
  };
  await svc.startReview({
    ...start,
    number: 54,
    extraRepos: [{ path: "/repo/web", base: "main" }],
  });
  await svc.stopReview(id, "user");
  await svc.startReview({ ...start, number: 54 });
  await waitFor(
    async () => (await svc.getReview(id)).state === "live",
    3000,
    "new start live",
  );
  const kickoffs = sent.length;
  detached.length = 0;
  release();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const session = await svc.getReview(id);
  assert.equal(session.state, "live");
  assert.equal(session.extraWorktrees, undefined);
  assert.equal(session.runs.at(-1)?.status, "running");
  assert.equal(sent.length, kickoffs, "the replaced launch sends no kickoff");
  assert.deepEqual(detached, []);
  await svc.stopReview(id, "user");
});

test("the review launch adds each context worktree with --add-dir after the fixed flags", () => {
  const launch = reviewLaunch({
    claudePath: "/bin/claude",
    claudeArgs: [],
    model: "claude-opus-5-5",
    effort: "high",
    ghConfigDir: path.join(env.root, "gh-empty"),
    addDirs: ["/ws/pr-1-context/web", "/ws/pr-1-context/lib"],
  });
  const mcp = launch.argv.indexOf("--strict-mcp-config");
  assert.deepEqual(launch.argv.slice(mcp + 1), [
    "--add-dir",
    "/ws/pr-1-context/web",
    "--add-dir",
    "/ws/pr-1-context/lib",
  ]);
});

const MAX_OUT = "CLAUDE_CODE_MAX_OUTPUT_TOKENS";

function maxOut(
  launch: { argv: string[]; env: Record<string, string> },
  claudePath = "/bin/claude",
): { argv: number; env: number } {
  const at = launch.argv.findIndex((a) => a.startsWith(`${MAX_OUT}=`));
  assert.ok(at >= 0 && at < launch.argv.indexOf(claudePath), "argv prefix");
  return {
    argv: Number(launch.argv[at].split("=")[1]),
    env: Number(launch.env[MAX_OUT]),
  };
}

test("BT-20: the review launch limits the output tokens of one response to the budget at the dearest rate, between 8192 and 32000", () => {
  const launch = (budgetUsd: number) =>
    reviewLaunch({
      claudePath: "/bin/claude",
      claudeArgs: [],
      model: "claude-haiku-5-5",
      effort: "low",
      ghConfigDir: path.join(env.root, "gh-empty"),
      budgetUsd,
    });
  assert.deepEqual(maxOut(launch(0.05)), { argv: 8192, env: 8192 });
  assert.deepEqual(maxOut(launch(3)), { argv: 32000, env: 32000 });
  const mid = maxOut(launch(0.5));
  assert.equal(mid.argv, mid.env);
  assert.ok(mid.env >= 9999 && mid.env <= 10000, String(mid.env));
});

test("BT-20: the output token limit reaches the final sandboxed stream launch in its argv and env", async (t) => {
  const { SANDBOX_EXEC } = await import("../domain/review-sandbox.js");
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) {
    t.skip(`needs macOS with ${SANDBOX_EXEC}`);
    return;
  }
  const { sandboxReviewLaunch } = await import("./pr-review-sandbox.js");
  const { streamChildEnv } = await import("../../modules/providers/index.js");
  const { run } = await import("../../shared/exec/index.js");
  const base = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "bt20-")));
  const worktree = path.join(base, "wt");
  const reviewDir = path.join(base, "review");
  const claudeConfigDir = path.join(reviewDir, "claude-config");
  const claude = path.join(base, "bin", "claude");
  fs.mkdirSync(path.dirname(claude), { recursive: true });
  fs.writeFileSync(claude, "#!/bin/sh\n", { mode: 0o755 });
  fs.mkdirSync(reviewDir, { recursive: true });
  await run("git", ["init", "-q", worktree]);
  const sandboxed = await sandboxReviewLaunch(
    reviewLaunch({
      claudePath: claude,
      claudeArgs: [],
      model: "claude-haiku-5-5",
      effort: "low",
      configDir: claudeConfigDir,
      ghConfigDir: path.join(reviewDir, "gh-config"),
      budgetUsd: 0.05,
    }),
    {
      worktree,
      reviewDir,
      claudeConfigDir,
      claudePath: claude,
      sourceConfigDir: path.join(env.home, ".claude"),
      token: "sk-ant-oat01-FAKE",
      home: env.home,
    },
  );
  const final = { argv: sandboxed.argv, env: streamChildEnv(sandboxed.env) };
  assert.equal(final.argv[0], SANDBOX_EXEC);
  assert.deepEqual(maxOut(final, claude), { argv: 8192, env: 8192 });
});

void test("the review worktree is a direct child of the sessions folder, also for dot names", () => {
  const root = path.join(env.root, "acme-sessions");
  assert.equal(
    svc.reviewWorktreePath(root, { owner: "acme", repo: "app", number: 12 }),
    path.join(root, "pr-acme-app-12"),
  );
  for (const [owner, repo] of [
    ["..", ".."],
    [".", "."],
    ["a/..", "../b"],
  ] as const) {
    const dir = svc.reviewWorktreePath(root, { owner, repo, number: 7 });
    assert.equal(path.dirname(dir), root);
  }
});

const { gitOutput } = await import("../../test-support/git-fixtures.js");

type RawThread = Awaited<
  ReturnType<typeof tools.reviewThreads>
>["threads"][number];

const OLD = "2026-01-05T10:00:00Z";
let rawThreads: RawThread[] = [];
let threadsTruncated = false;
const replies: { commentId: number; body: string }[] = [];
const replyFails = new Set<number>();
let commentSeq = 100;

Object.assign(tools, {
  reviewThreads: () =>
    Promise.resolve({ threads: rawThreads, truncated: threadsTruncated }),
  postThreadReply: (
    _o: string,
    _r: string,
    _n: number,
    commentId: number,
    body: string,
  ) => {
    if (replyFails.has(commentId)) {
      return Promise.reject(new Error("GitHub answered 502"));
    }
    replies.push({ commentId, body });
    return Promise.resolve({ id: 1, url: "https://github.com/acme/api/r" });
  },
});

async function reReviewRepo(number: number) {
  const dir = path.join(root, `pr-acme-api-${number}`);
  fs.mkdirSync(dir, { recursive: true });
  await gitOutput(dir, "init", "-q", "-b", "main");
  const commit = async (files: Record<string, string | null>) => {
    for (const [file, text] of Object.entries(files)) {
      const target = path.join(dir, file);
      if (text === null) fs.rmSync(target);
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
      }
    }
    await gitOutput(dir, "add", "-A");
    await gitOutput(
      dir,
      "-c",
      "user.email=t@example.com",
      "-c",
      "user.name=t",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "change",
    );
    return gitOutput(dir, "rev-parse", "HEAD");
  };
  return { dir, commit };
}

function rawThread(
  id: string,
  base: string,
  opts: {
    author?: string;
    isBot?: boolean;
    reviewId?: number | null;
    path?: string;
    line?: number | null;
    isOutdated?: boolean;
    isResolved?: boolean;
    more?: RawThread["comments"];
  } = {},
): RawThread {
  commentSeq += 1;
  return {
    id,
    isResolved: opts.isResolved ?? false,
    isOutdated: opts.isOutdated ?? false,
    path: opts.path ?? "src/a.ts",
    line: opts.line === undefined ? 2 : opts.line,
    originalLine: opts.line === null ? 5 : 2,
    comments: [
      {
        id: commentSeq,
        reviewId: opts.reviewId ?? null,
        originalCommit: base,
        author: opts.author ?? "coderabbitai[bot]",
        isBot: opts.isBot ?? true,
        body: `Comment on ${id}`,
        createdAt: OLD,
        inReplyTo: null,
      },
      ...(opts.more ?? []),
    ],
  };
}

function atHead(head: string) {
  const saved = {
    prepareWorktree: tools.prepareWorktree,
    updateWorktree: tools.updateWorktree,
  };
  let updates = 0;
  pr = { state: "open", headSha: head, author: "mchen", base: "main" };
  tools.prepareWorktree = () => Promise.resolve(head);
  tools.updateWorktree = () => {
    updates += 1;
    return Promise.resolve(head);
  };
  return {
    updates: () => updates,
    restore: () => {
      Object.assign(tools, saved);
      pr = { state: "open", headSha: SHA, author: "mchen", base: "main" };
    },
  };
}

const reReviewFile = (id: string, runId: string) =>
  JSON.parse(
    fs.readFileSync(store.reviewFile(id, runId, "re-review.json"), "utf8"),
  ) as {
    newBase: string;
    changedFiles: string[];
    ranges: Record<string, string[]>;
    warnings: string[];
    threads: {
      id: string;
      originalLine: number | null;
      outdated: boolean;
      diffBase: string;
      previousVerdict: string | null;
      warning?: string;
      comments: { author: string; body: string }[];
    }[];
  };

const runOf = async (id: string) => (await svc.getReview(id)).runs.at(-1)!;

const running = (id: string) =>
  waitFor(async () => (await runOf(id)).status === "running", 3000, "running");

test("a re-review start on a pull request with no open thread refuses with nothing-to-re-review and makes no session", async () => {
  clones = { "acme/api": [API_CLONE] };
  const head = atHead(SHA);
  rawThreads = [rawThread("PRRT_done", BASE_SHA, { isResolved: true })];
  const before = sent.length;
  try {
    await assert.rejects(
      svc.startReview({ ...start, number: 41, mode: "re-review" }),
      {
        code: "nothing-to-re-review",
        details: {
          message:
            "This pull request has no open review threads. Nothing to re-review.",
        },
      },
    );
    assert.equal(await store.readReviewSession("acme__api__41"), null);
    rawThreads = [rawThread("PRRT_head", SHA)];
    await assert.rejects(
      svc.startReview({ ...start, number: 41, mode: "re-review" }),
      {
        code: "nothing-to-re-review",
        details: {
          message:
            "No new commits or comments since the last check. Nothing to re-review.",
        },
      },
    );
    assert.equal(await store.readReviewSession("acme__api__41"), null);
    assert.equal(sent.length, before);
  } finally {
    head.restore();
  }
});

const replacementPlaybooks = () =>
  Promise.resolve([
    { name: start.playbook, review: "colleague", body: "Review it." },
    { name: "Own review", review: "own", body: "Check it." },
  ]);

test("replacement start preserves the live session, stream and run on refusal", async (t) => {
  t.mock.method(tools, "loadPlaybooks", replacementPlaybooks);
  clones = { "acme/api": [API_CLONE] };
  busy = false;
  const number = 81;
  const id = await startLive(number);
  try {
    const run = await runOf(id);
    const req = { ...start, number, replaceRunId: run.id };
    await assert.rejects(svc.startReview(req), { code: "run-in-progress" });
    await store.writeReviewRun(id, { ...run, status: "done" });
    const before = await svc.getReview(id);
    const stops = streamStops.length;
    const sends = sent.length;
    for (const [playbook, code] of [
      ["", "playbook-needed"],
      ["Nope", "unknown-playbook"],
      ["Own review", "playbook-case"],
    ] as const) {
      await assert.rejects(svc.startReview({ ...req, playbook }), { code });
    }
    await assert.rejects(
      svc.startReview({ ...req, replaceRunId: "mj0aaaaa-0a0b01" }),
      { code: "stale-run" },
    );
    assert.deepEqual(await svc.getReview(id), before);
    assert.equal(streamStops.length, stops);
    assert.equal(sent.length, sends);
  } finally {
    await svc.stopReview(id, "user");
  }
});

test("replacement start stops the validated session once and adds a full run", async (t) => {
  t.mock.method(tools, "loadPlaybooks", replacementPlaybooks);
  clones = { "acme/api": [API_CLONE] };
  busy = false;
  const number = 82;
  const id = await startLive(number);
  try {
    const run = await runOf(id);
    await store.writeReviewRun(id, { ...run, status: "done" });
    const stops = streamStops.length;
    await svc.startReview({ ...start, number, replaceRunId: run.id });
    await running(id);
    assert.deepEqual(streamStops.slice(stops), ["review:" + id]);
    const session = await svc.getReview(id);
    assert.equal(session.runs.length, 2);
    assert.equal(session.runs[0]?.id, run.id);
    assert.notEqual(session.runs[1]?.id, run.id);
  } finally {
    await svc.stopReview(id, "user");
  }
});

const R0 = "mj0aaaaa-0a0b01";

async function seedLiveReview(number: number) {
  const id = "acme__api__" + String(number);
  const replaceRunId = R0;
  clones = { "acme/api": [API_CLONE] };
  busy = false;
  await store.writeReviewSession({
    id,
    owner: start.owner,
    repo: start.repo,
    number,
    author: "mchen",
    isMine: false,
    repoPath: API_CLONE.path,
    worktreePath: path.join(root, "pr-acme-api-" + String(number)),
    runtime: "stream",
    state: "live",
    latestHeadSha: SHA,
    runs: [],
    posts: [],
  });
  await store.createReviewRun(id, {
    id: replaceRunId,
    headSha: SHA,
    playbook: start.playbook,
    model: start.model,
    effort: start.effort,
    capUsd: start.capUsd,
    status: "done",
    startedAt: OLD,
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: store.reviewFile(id, replaceRunId, "findings.json"),
    findings: [],
    dismissed: [],
    edits: {},
  });
  return {
    id,
    req: { ...start, number, replaceRunId },
    stops: streamStops.length,
  };
}

test("replacement start with changed repositories keeps the live session when no thread is due", async (t) => {
  const { id, req, stops } = await seedLiveReview(83);
  t.mock.method(tools, "reviewThreads", () =>
    Promise.resolve({ threads: [], truncated: false }),
  );
  const before = await svc.getReview(id);
  await assert.rejects(
    svc.startReview({
      ...req,
      mode: "re-review",
      playbook: "",
      extraRepos: [{ path: "/repo/web", base: "main" }],
    }),
    { code: "nothing-to-re-review" },
  );
  const after = await svc.getReview(id);
  assert.equal(after.state, "live");
  assert.deepEqual(after, before);
  assert.equal(streamStops.length, stops);
});

test("replacement start refuses while the review locks are held", async () => {
  const { id, req, stops } = await seedLiveReview(84);
  await svc.holdReviewLocks(id, () =>
    assert.rejects(svc.startReview(req), { code: "review-busy" }),
  );
  assert.equal(streamStops.length, stops);
  assert.equal((await svc.getReview(id)).state, "live");
});

test("replacement start detects a stop during validation without stopping the stream twice", async (t) => {
  const { id, req, stops } = await seedLiveReview(85);
  t.mock.method(tools, "loadPlaybooks", replacementPlaybooks);
  t.mock.method(tools, "prState", async () => {
    await svc.stopReview(id, "user");
    return pr;
  });
  await assert.rejects(svc.startReview(req), { code: "stale-run" });
  assert.deepEqual(streamStops.slice(stops), ["review:" + id]);
  const session = await svc.getReview(id);
  assert.equal(session.state, "stopped");
  assert.equal(session.runs.length, 1);
});

const ID42 = "acme__api__42";
async function prepareThreadReview() {
  const repo42 = await reReviewRepo(42);
  const c0 = await repo42.commit({
    "src/a.ts": "a\nb\n",
    "src/b.ts": "x\n",
    "src/old.ts": "1\n2\n3\n4\n5\n",
  });
  const c1 = await repo42.commit({ "src/a.ts": "a\nbad\n" });
  const c2 = await repo42.commit({ "src/a.ts": "a\ngood\n" });
  const c3 = await repo42.commit({ "src/old.ts": null });

  clones = { "acme/api": [API_CLONE] };
  busy = false;
  await store.writeReviewSession({
    id: ID42,
    owner: "acme",
    repo: "api",
    number: 42,
    author: "mchen",
    isMine: false,
    repoPath: API_CLONE.path,
    worktreePath: repo42.dir,
    runtime: "stream",
    state: "stopped",
    stoppedReason: "user",
    latestHeadSha: c1,
    runs: [],
    posts: [],
  });
  await store.createReviewRun(ID42, {
    id: R0,
    headSha: c1,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
    status: "done",
    startedAt: "2026-01-04T10:00:00.000Z",
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: store.reviewFile(ID42, R0, "findings.json"),
    findings: [
      {
        id: "f1",
        file: "src/a.ts",
        line: 2,
        severity: "blocker",
        comment: "Fix b",
        reason: "R",
      },
      {
        id: "f9",
        file: "src/b.ts",
        line: 1,
        severity: "nit",
        comment: "Body note",
        reason: "R",
      },
    ],
    dismissed: [],
    edits: {},
  });
  await store.writeReviewPost(ID42, {
    id: "mj0aaaaa-0a0b02",
    runId: R0,
    headSha: c1,
    postedAt: "2026-01-04T11:00:00.000Z",
    reviewUrl: "https://github.com/acme/api/pull/42#pullrequestreview-901",
    reviewId: 901,
    inlineFindingIds: ["f1"],
    bodyFindingIds: ["f9"],
    body: "Body note",
  });
  rawThreads = [
    rawThread("PRRT_d", c1, {
      author: "yash",
      isBot: false,
      reviewId: 901,
    }),
    rawThread("PRRT_u", c1, { author: "yash", isBot: false, reviewId: 555 }),
    rawThread("PRRT_b1", c1),
    rawThread("PRRT_b2", c1, { author: "copilot[bot]" }),
    rawThread("PRRT_o", c1, {
      author: "mchen",
      isBot: false,
      path: "src/old.ts",
      line: null,
      isOutdated: true,
    }),
    rawThread("PRRT_r", c1, { isResolved: true }),
  ];
  const head = atHead(c3);
  try {
    await svc.startReview({ ...start, number: 42, mode: "re-review" });
    await running(ID42);
  } finally {
    head.restore();
  }
  const run = await runOf(ID42);
  const kickoff = sent.at(-1)!;
  fs.writeFileSync(
    run.findingsPath,
    JSON.stringify({
      version: 1,
      headSha: c3,
      status: "done",
      threads: [
        {
          threadId: "PRRT_d",
          verdict: "handled",
          reason: "b is fixed",
          proof: { commit: c2.slice(0, 8), file: "src/a.ts", lines: [2, 2] },
        },
        {
          threadId: "PRRT_u",
          verdict: "partly",
          reason: "half done",
          proof: { commit: c0 },
        },
        {
          threadId: "PRRT_o",
          verdict: "handled",
          reason: `file removed in ${c3}`,
          proof: { commit: c3, file: "src/old.ts" },
        },
        { threadId: "body:f9", verdict: "not-correct", reason: "b is fine" },
        { threadId: "PRRT_b1", verdict: "not-handled", reason: "no change" },
        {
          threadId: "PRRT_b2",
          verdict: "handled",
          reason: "done",
          proof: { commit: c2 },
        },
        { threadId: "PRRT_x", verdict: "handled", reason: "unknown" },
      ],
      findings: [
        {
          id: "n1",
          file: "src/a.ts",
          line: 2,
          severity: "should-fix",
          comment: "C",
          reason: "R",
        },
        {
          id: "n2",
          file: "src/b.ts",
          line: 1,
          severity: "blocker",
          comment: "C",
          reason: "R",
        },
      ],
    }),
  );
  await waitFor(
    async () => (await runOf(ID42)).status === "done",
    3000,
    "done",
  );
  const done = await runOf(ID42);
  return { c1, c2, c3, run, kickoff, done };
}

let threadReview: ReturnType<typeof prepareThreadReview> | undefined;
function completedThreadReview() {
  threadReview ??= prepareThreadReview();
  return threadReview;
}

test("a re-review start checks the threads of Dispatch, the user and two bots, proves a fix by a commit in its range and keeps an outdated thread whose file is gone", async () => {
  const { c1, c2, c3, run, kickoff, done } = await completedThreadReview();
  assert.equal(run.kind, "re-review");
  assert.equal(run.skippedResolved, 1);
  assert.deepEqual(
    run.threads?.map((t) => [t.id, t.origin]),
    [
      ["PRRT_d", "dispatch"],
      ["PRRT_u", "user"],
      ["PRRT_b1", "bot"],
      ["PRRT_b2", "bot"],
      ["PRRT_o", "other"],
      ["body:f9", "dispatch"],
    ],
  );
  assert.ok(kickoff.startsWith("## Re-review context\n"), kickoff);
  assert.ok(!kickoff.includes("Review it."));
  assert.ok(!kickoff.includes("Comment on PRRT_u"));
  assert.ok(kickoff.includes("Threads to check: 6"));
  assert.ok(kickoff.includes(store.reviewFile(ID42, run.id, "re-review.json")));
  const file = reReviewFile(ID42, run.id);
  assert.equal(file.newBase, c1);
  assert.deepEqual(file.changedFiles.sort(), ["src/a.ts", "src/old.ts"]);
  assert.deepEqual(file.ranges.PRRT_d, [c3, c2]);
  assert.deepEqual(file.ranges["body:f9"], [c3, c2]);
  const outdated = file.threads.find((t) => t.id === "PRRT_o")!;
  assert.deepEqual(
    [outdated.outdated, outdated.originalLine, outdated.diffBase],
    [true, 5, c1],
  );
  assert.deepEqual(file.threads.find((t) => t.id === "body:f9")?.comments, [
    {
      author: "Dispatch",
      body: "Body note",
      createdAt: "2026-01-04T11:00:00.000Z",
    },
  ]);
  assert.deepEqual(
    done.verdicts?.map((v) => [v.threadId, v.verdict, v.proven]),
    [
      ["PRRT_d", "handled", true],
      ["PRRT_u", "partly", false],
      ["PRRT_o", "handled", true],
      ["body:f9", "not-correct", false],
      ["PRRT_b1", "not-handled", false],
      ["PRRT_b2", "handled", true],
    ],
  );
  assert.equal(done.verdicts?.[0].proof?.commit, c2);
  assert.deepEqual(
    done.findings.map((f) => f.id),
    ["n1"],
  );
});

test("a second click after a re-review with no new commit and no new comment refuses with nothing-to-re-review and makes no run", async () => {
  const { c3 } = await completedThreadReview();
  const head = atHead(c3);
  const runs = (await svc.getReview(ID42)).runs.length;
  const before = sent.length;
  try {
    await assert.rejects(svc.reReview(ID42), {
      code: "nothing-to-re-review",
      details: {
        message:
          "No new commits or comments since the last check. Nothing to re-review.",
      },
    });
    assert.equal(head.updates(), 0);
  } finally {
    head.restore();
  }
  assert.equal((await svc.getReview(ID42)).runs.length, runs);
  assert.equal(sent.length, before);
});

test("a new comment makes only its thread due, and the other threads keep their verdict and the verdict of the user", async () => {
  const { c2, c3 } = await completedThreadReview();
  const first = await runOf(ID42);
  await assert.rejects(
    svc.setThreadVerdict(ID42, first.id, "PRRT_nope", "handled"),
    { code: "unknown-thread" },
  );
  await svc.setThreadVerdict(ID42, first.id, "PRRT_b1", "handled");
  await svc.setThreadVerdict(ID42, first.id, "PRRT_b2", "partly");
  await svc.setThreadVerdict(ID42, first.id, "PRRT_b2", null);
  assert.deepEqual((await runOf(ID42)).verdictEdits, { PRRT_b1: "handled" });
  const user = rawThreads[1];
  user.comments.push({
    ...user.comments[0],
    id: 999,
    author: "mchen",
    body: "Will not fix the rest",
    createdAt: "2099-01-01T00:00:00Z",
    inReplyTo: user.comments[0].id,
  });
  const head = atHead(c3);
  try {
    await svc.reReview(ID42);
  } finally {
    head.restore();
  }
  const run = await runOf(ID42);
  assert.equal(run.kind, "re-review");
  assert.equal(run.previousRunId, first.id);
  assert.equal(run.capUsd, first.capUsd);
  assert.deepEqual(
    run.verdicts?.map((v) => v.threadId),
    ["PRRT_d", "PRRT_b1", "PRRT_b2", "PRRT_o", "body:f9"],
  );
  assert.deepEqual(run.verdictEdits, { PRRT_b1: "handled" });
  const file = reReviewFile(ID42, run.id);
  assert.deepEqual(
    file.threads.map((t) => [t.id, t.previousVerdict, t.comments.length]),
    [["PRRT_u", "partly", 2]],
  );
  assert.deepEqual(file.changedFiles, []);
  assert.ok(sent.at(-1)!.includes("Threads to check: 1"));
  fs.writeFileSync(
    run.findingsPath,
    JSON.stringify({
      version: 1,
      headSha: c3,
      status: "done",
      threads: [
        {
          threadId: "PRRT_u",
          verdict: "partly",
          reason: "the rest is open",
          proof: { commit: c2 },
        },
      ],
      findings: [],
    }),
  );
  await waitFor(
    async () => (await runOf(ID42)).status === "done",
    3000,
    "done",
  );
  assert.deepEqual(
    (await runOf(ID42)).verdicts?.map((v) => [v.threadId, v.verdict]),
    [
      ["PRRT_d", "handled"],
      ["PRRT_b1", "not-handled"],
      ["PRRT_b2", "handled"],
      ["PRRT_o", "handled"],
      ["body:f9", "not-correct"],
      ["PRRT_u", "partly"],
    ],
  );
});

async function completedReReview(number: number) {
  const { id } = await seedLiveReview(number);
  const full = await runOf(id);
  const threads = [
    ["PRRT_d", "dispatch"],
    ["PRRT_u", "user"],
    ["PRRT_b1", "bot"],
    ["PRRT_b2", "bot"],
    ["PRRT_o", "other"],
    ["body:f9", "dispatch"],
  ] as const;
  for (const [runId, startedAt, previousRunId] of [
    ["mj0aaaaa-0a0b02", "2026-01-06T10:00:00Z", full.id],
    ["mj0aaaaa-0a0b03", "2026-01-07T10:00:00Z", "mj0aaaaa-0a0b02"],
  ] as const) {
    await store.createReviewRun(id, {
      ...full,
      id: runId,
      startedAt,
      previousRunId,
      kind: "re-review",
      playbook: "",
      findingsPath: store.reviewFile(id, runId, "findings.json"),
      threads: threads.map(([threadId, origin], index) => ({
        id: threadId,
        origin,
        author: "ana",
        path: "src/a.ts",
        line: 2,
        outdated: false,
        firstComment: "Check this",
        firstCommentId: threadId === "body:f9" ? null : index + 1,
        diffBase: BASE_SHA,
        lastCommentAt: OLD,
      })),
      verdicts: [
        {
          threadId: "PRRT_d",
          verdict: "handled",
          reason: "fixed",
          proven: true,
        },
        {
          threadId: "PRRT_u",
          verdict: "partly",
          reason: "still open",
          proven: false,
        },
        {
          threadId: "body:f9",
          verdict: "not-correct",
          reason: "fine",
          proven: false,
        },
      ],
    });
  }
  replies.length = 0;
  replyFails.clear();
  return { id, run: await runOf(id) };
}

test("a re-review post sends the replies one by one, then one review, stops at the first failed reply and never replies twice on a retry", async () => {
  const { id, run } = await completedReReview(86);
  const commentOf = (threadId: string) =>
    run.threads!.find((t) => t.id === threadId)!.firstCommentId!;
  const postReview = tools.postReview;
  tools.postReview = (
    _o: string,
    _r: string,
    _n: number,
    payload: ReviewPayload,
  ) => {
    posted.push(payload);
    return Promise.resolve({
      url: "https://github.com/acme/api/pull/86#pullrequestreview-777",
      id: 777,
    });
  };
  const head = atHead(run.headSha);
  const reviews = posted.length;
  try {
    pr = { ...pr, headSha: "e".repeat(40) };
    await assert.rejects(
      svc.postReReview(id, {
        runId: run.id,
        replies: [{ threadId: "PRRT_u", body: "Please finish" }],
        findingIds: [],
      }),
      { code: "head-moved" },
    );
    pr = { ...pr, headSha: run.headSha };
    await assert.rejects(
      svc.postReReview(id, {
        runId: run.id,
        replies: [{ threadId: "body:f9", body: "x" }],
        findingIds: [],
      }),
      { code: "no-thread-to-reply" },
    );
    await assert.rejects(
      svc.postReReview(id, {
        runId: run.previousRunId!,
        replies: [],
        findingIds: [],
        summary: "s",
      }),
      { code: "stale-run" },
    );
    assert.equal(replies.length, 0);
    replyFails.add(commentOf("PRRT_b1"));
    const request = {
      runId: run.id,
      replies: [
        { threadId: "PRRT_u", body: "Please finish the rest" },
        { threadId: "PRRT_b1", body: "Done in a later commit" },
        { threadId: "PRRT_d", body: "Thanks" },
      ],
      findingIds: [],
      summary: "3 threads checked.",
    };
    const partial = await svc.postReReview(id, request);
    assert.equal(partial.post?.partial, true);
    assert.deepEqual(partial.post?.replyThreadIds, ["PRRT_u"]);
    assert.deepEqual(partial.failed, ["PRRT_b1", "PRRT_d"]);
    assert.match(partial.error ?? "", /502/);
    assert.equal(posted.length, reviews);
    replyFails.clear();
    const rest = await svc.postReReview(id, request);
    assert.deepEqual(rest.failed, []);
    assert.deepEqual(rest.post?.replyThreadIds, ["PRRT_b1", "PRRT_d"]);
    assert.notEqual(rest.post?.partial, true);
    assert.equal(rest.post?.reviewId, 777);
    assert.equal(rest.post?.event, "COMMENT");
    assert.deepEqual(
      replies.map((r) => r.commentId),
      [commentOf("PRRT_u"), commentOf("PRRT_b1"), commentOf("PRRT_d")],
    );
    assert.equal(posted.length, reviews + 1);
    assert.equal(posted.at(-1)?.body, "3 threads checked.");
    await assert.rejects(svc.postReReview(id, request), {
      code: "already-posted",
    });
    assert.equal(posted.length, reviews + 1);
    await assert.rejects(
      svc.postReReview(id, { ...request, summary: undefined }),
      { code: "already-posted" },
    );
    const saved = (await svc.getReview(id)).posts.filter(
      (p) => p.runId === run.id,
    );
    assert.deepEqual(
      saved.map((p) => p.partial === true),
      [true, false],
    );
    assert.deepEqual(
      saved.map((p) => p.replyThreadIds),
      [["PRRT_u"], ["PRRT_b1", "PRRT_d"]],
    );
  } finally {
    head.restore();
    tools.postReview = postReview;
  }
});

test("a re-review post sends no review when the head moves or the pull request closes during the replies, and a retry posts the review only", async () => {
  const { id, run } = await completedReReview(87);
  const postThreadReply = tools.postThreadReply;
  const head = atHead(run.headSha);
  const reviews = posted.length;
  const sentReplies = replies.length;
  let during: () => void = () => {};
  tools.postThreadReply = async (...args) => {
    const answer = await postThreadReply(...args);
    during();
    return answer;
  };
  try {
    during = () => {
      pr = { ...pr, headSha: "e".repeat(40) };
    };
    const request = {
      runId: run.id,
      replies: [{ threadId: "PRRT_b2", body: "Thanks" }],
      findingIds: [],
      summary: "1 thread checked.",
    };
    const moved = await svc.postReReview(id, request);
    assert.deepEqual(moved, {
      post: moved.post,
      failed: [],
      error: "head-moved",
    });
    assert.deepEqual(moved.post?.replyThreadIds, ["PRRT_b2"]);
    assert.equal(moved.post?.partial, true);
    assert.equal(moved.post?.reviewUrl, "");
    assert.equal(posted.length, reviews);
    during = () => {
      pr = { ...pr, state: "closed" };
    };
    pr = { ...pr, headSha: run.headSha };
    const closed = await svc.postReReview(id, {
      ...request,
      replies: [{ threadId: "PRRT_o", body: "Thanks" }],
    });
    pr = { ...pr, state: "open" };
    assert.equal(closed.error, "pr-not-open");
    assert.equal(closed.post?.partial, true);
    assert.equal(posted.length, reviews);
    during = () => {};
    const retry = await svc.postReReview(id, request);
    assert.deepEqual(retry.failed, []);
    assert.equal(retry.error, undefined);
    assert.equal(posted.length, reviews + 1);
    assert.equal(posted.at(-1)?.body, "1 thread checked.");
    assert.equal(replies.length, sentReplies + 2);
  } finally {
    tools.postThreadReply = postThreadReply;
    head.restore();
  }
});

test("a re-review Approve is refused while a thread of the user is not handled, and a verdict of the user allows it once", async () => {
  const { id, run } = await completedReReview(88);
  const head = atHead(run.headSha);
  const reviews = posted.length;
  try {
    const approve = {
      runId: run.id,
      replies: [],
      findingIds: [],
      event: "APPROVE" as const,
    };
    await assert.rejects(svc.postReReview(id, approve), {
      code: "approve-blocked",
      details: { message: "1 of your threads is not handled." },
    });
    assert.equal(posted.length, reviews);
    await svc.setThreadVerdict(id, run.id, "PRRT_u", "handled");
    const withBlocker = await runOf(id);
    await store.writeReviewRun(id, {
      ...withBlocker,
      findings: [
        {
          id: "n3",
          file: "src/a.ts",
          line: 2,
          severity: "blocker",
          comment: "C",
          reason: "R",
        },
      ],
      kept: ["n3"],
    });
    await assert.rejects(svc.postReReview(id, approve), {
      code: "approve-blocked",
      details: { message: "1 new blocker needs a fix." },
    });
    await svc.decideFindings(id, run.id, {
      findingIds: ["n3"],
      decision: "dismiss",
    });
    const result = await svc.postReReview(id, approve);
    assert.equal(result.post?.event, "APPROVE");
    assert.equal(posted.at(-1)?.event, "APPROVE");
    await assert.rejects(svc.postReReview(id, approve), {
      code: "already-approved",
    });
  } finally {
    head.restore();
  }
});

test("a completed replies-only post has no review URL and is not partial", async () => {
  const { id, run } = await completedReReview(89);
  const first = run.threads?.[0];
  assert.ok(first);
  await store.writeReviewRun(id, {
    ...run,
    threads: [
      ...(run.threads ?? []),
      { ...first, id: "PRRT_extra", firstCommentId: 9999 },
    ],
  });
  const head = atHead(run.headSha);
  try {
    const result = await svc.postReReview(id, {
      runId: run.id,
      replies: [{ threadId: "PRRT_extra", body: "Thanks" }],
      findingIds: [],
    });
    assert.equal(result.post?.reviewUrl, "");
    assert.notEqual(result.post?.partial, true);
    assert.deepEqual(result.post?.replyThreadIds, ["PRRT_extra"]);
  } finally {
    head.restore();
  }
});

test("a full run after a re-review uses the previous full findings and playbook", async () => {
  const { id, run: previous } = await completedReReview(90);
  const head = atHead(previous.headSha);
  try {
    const session = await svc.runAgain(id);
    const run = session.runs.at(-1);
    assert.equal(run?.previousRunId, R0);
    assert.equal(run?.playbook, "Colleague review");
    assert.ok(sent.at(-1)?.includes(store.reviewFile(id, R0, "findings.json")));
  } finally {
    head.restore();
  }
});

test("a force push that removes the diff base compares with the merge base and warns, on a pull request that Dispatch never reviewed", async () => {
  const repo = await reReviewRepo(43);
  const base = await repo.commit({ "src/a.ts": "a\n" });
  const reviewed = await repo.commit({ "src/a.ts": "a\nb\n" });
  await gitOutput(repo.dir, "reset", "-q", "--hard", base);
  const head43 = await repo.commit({ "src/a.ts": "a\nc\n" });
  rawThreads = [
    rawThread("PRRT_f1", reviewed),
    rawThread("PRRT_f2", "d".repeat(40)),
  ];
  const mergeBase = tools.mergeBase;
  tools.mergeBase = () => Promise.resolve(base);
  const head = atHead(head43);
  try {
    await svc.startReview({ ...start, number: 43, mode: "re-review" });
    await running("acme__api__43");
  } finally {
    head.restore();
    tools.mergeBase = mergeBase;
  }
  const run = await runOf("acme__api__43");
  assert.equal(run.kind, "re-review");
  assert.equal(run.previousRunId, undefined);
  assert.deepEqual(
    run.threads?.map((t) => [t.id, t.diffBase, t.warning]),
    [
      ["PRRT_f1", base, svc.FORCE_PUSH_WARNING],
      ["PRRT_f2", base, svc.FORCE_PUSH_WARNING],
    ],
  );
  assert.equal(
    svc.FORCE_PUSH_WARNING,
    "The reviewed commit is gone after a force push. Compared with the base branch.",
  );
  const file = reReviewFile("acme__api__43", run.id);
  assert.deepEqual(file.ranges, { PRRT_f1: [head43], PRRT_f2: [head43] });
  assert.equal(file.newBase, base);
  assert.deepEqual(file.changedFiles, ["src/a.ts"]);
  assert.equal(file.threads[0].warning, svc.FORCE_PUSH_WARNING);
  assert.ok(sent.at(-1)!.startsWith("## Re-review context\n"));
});

test("a session with only re-reviews needs a playbook before a full run", async () => {
  const id = "acme__api__43";
  await store.writeReviewRun(id, { ...(await runOf(id)), status: "done" });
  const count = (await svc.getReview(id)).runs.length;
  await assert.rejects(svc.runAgain(id), { code: "playbook-needed" });
  assert.equal((await svc.getReview(id)).runs.length, count);
});

test("a pull request with 80 threads checks each one, keeps 20 comments of a long thread and warns when GitHub had more threads", async () => {
  const repo = await reReviewRepo(44);
  const base = await repo.commit({ "src/a.ts": "a\n" });
  const head44 = await repo.commit({ "src/a.ts": "a\nb\n" });
  const long = Array.from({ length: 24 }, (_, i) => ({
    id: 5000 + i,
    reviewId: null,
    originalCommit: base,
    author: "mchen",
    isBot: false,
    body: `Answer ${String(i)}`,
    createdAt: OLD,
    inReplyTo: null,
  }));
  rawThreads = Array.from({ length: 80 }, (_, i) =>
    rawThread(`PRRT_${String(i)}`, base, i === 0 ? { more: long } : {}),
  );
  threadsTruncated = true;
  const head = atHead(head44);
  try {
    await svc.startReview({ ...start, number: 44, mode: "re-review" });
    await running("acme__api__44");
  } finally {
    head.restore();
    threadsTruncated = false;
  }
  const run = await runOf("acme__api__44");
  assert.equal(run.threads?.length, 80);
  assert.ok(run.warnings?.some((w) => w.includes("more than 300")));
  const file = reReviewFile("acme__api__44", run.id);
  assert.equal(file.threads.length, 80);
  const comments = file.threads[0].comments.map((c) => c.body);
  assert.equal(comments.length, 20);
  assert.equal(comments[0], "Comment on PRRT_0");
  assert.equal(comments.at(-1), "Answer 23");
  assert.ok(sent.at(-1)!.includes("Threads to check: 80"));
});

test(
  "a tmux review whose claude ended its turn does not stay running",
  { todo: "the review tick of a tmux review reads the cost and not the turn" },
  async () => {
    const id = await startLive(46);
    const capture = tools.capturePane;
    tools.capturePane = () =>
      Promise.resolve("⏺ I read the first file.\n\n❯ \n  ? for shortcuts\n");
    try {
      await store.writeReviewSession({
        ...(await svc.getReview(id)),
        runtime: undefined,
        tmuxSession: "dsp-pr-acme-api-46",
      });
      await svc.prReviewTick(false);
      await svc.prReviewTick(false);
      const review = await svc.getReview(id);
      assert.equal(review.state, "live");
      assert.equal(review.runtime, undefined);
      assert.notEqual(
        review.runs.at(-1)?.status,
        "running",
        "In progress rule: a review whose turn ended must not read as running",
      );
    } finally {
      tools.capturePane = capture;
    }
  },
);

test("a review cap never presses Escape on a permission dialog", async (t) => {
  const id = await startLive(47);
  const name = "dsp-pr-acme-api-47";
  await store.writeReviewSession({
    ...(await svc.getReview(id)),
    runtime: undefined,
    tmuxSession: name,
  });
  const pane =
    "Opus 5.5 · high  │  ████░░░░░░   38%  76k/200k\nGROUP-1 │ $999.00\n";
  let dialog = true;
  t.mock.method(tools, "capturePane", (target: string) =>
    Promise.resolve(
      target !== name
        ? ""
        : pane +
            (dialog
              ? "Do you want to proceed?\n ❯ 1. Yes\n  2. No\n esc to cancel"
              : "esc to interrupt"),
    ),
  );
  const escape = t.mock.method(tools, "sendEscape", async () => {});
  await svc.prReviewTick(false);
  assert.equal(escape.mock.callCount(), 0);
  dialog = false;
  await svc.prReviewTick(false);
  assert.equal(escape.mock.callCount(), 1);
});

test("the review record retains the context window across a later cost write", async () => {
  const id = "acme__api__987";
  await store.writeReviewSession({
    id,
    owner: "acme",
    repo: "api",
    number: 987,
    author: "dev",
    isMine: false,
    repoPath: root,
    worktreePath: root,
    runtime: "stream",
    state: "live",
    latestHeadSha: SHA,
    runs: [],
    posts: [],
  });
  await svc.reviewStreamPort.addCost(id, `review:${id}`, 0.5, 1000000);
  await svc.reviewStreamPort.addCost(id, `review:${id}`, 0.25);
  const saved = await store.readReviewSession(id);
  assert.equal(saved?.contextMax, 1000000);
  assert.equal(saved?.cost, 0.75);
});

test("review launch preserves the full isolation prefix, model and environment", () => {
  const launch = reviewLaunch({
    claudePath: "/bin/claude",
    claudeArgs: [],
    model: "sonnet",
    effort: "high",
    ghConfigDir: "/work/gh",
    configDir: "/work/account",
    budgetUsd: 100,
  });
  assert.deepEqual(launch, {
    argv: [
      "env",
      "-u",
      "GH_TOKEN",
      "-u",
      "GITHUB_TOKEN",
      "-u",
      "GH_ENTERPRISE_TOKEN",
      "-u",
      "GITHUB_ENTERPRISE_TOKEN",
      "-u",
      "SSH_AUTH_SOCK",
      "GH_CONFIG_DIR=/work/gh",
      "GIT_TERMINAL_PROMPT=0",
      "GIT_CONFIG_GLOBAL=/dev/null",
      "GIT_CONFIG_COUNT=1",
      "GIT_CONFIG_KEY_0=credential.helper",
      "GIT_CONFIG_VALUE_0=",
      "CLAUDE_CODE_MAX_OUTPUT_TOKENS=32000",
      "/bin/claude",
      "--model",
      "sonnet",
      "--effort",
      "high",
      "--setting-sources",
      "user",
      "--strict-mcp-config",
    ],
    env: {
      CLAUDE_CONFIG_DIR: "/work/account",
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      GH_ENTERPRISE_TOKEN: "",
      GITHUB_ENTERPRISE_TOKEN: "",
      SSH_AUTH_SOCK: "",
      GH_CONFIG_DIR: "/work/gh",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: "32000",
    },
  });
});

test("a review stream passes the remaining budget and optional conversation to the launcher", async () => {
  const id = "team__repo__9";
  await store.writeReviewSession({
    id,
    owner: "team",
    repo: "repo",
    number: 9,
    author: "writer",
    isMine: false,
    repoPath: "/work/repo",
    worktreePath: "/work/review",
    state: "live",
    runtime: "stream",
    latestHeadSha: "a",
    runs: [],
    posts: [],
  });
  await store.createReviewRun(id, {
    id: "mihx1a2b-0a1b2c",
    headSha: "a",
    playbook: "check",
    model: "sonnet",
    effort: "high",
    capUsd: 3,
    status: "running",
    startedAt: "2026-01-01T00:00:00Z",
    costAtStartUsd: 0,
    costUsd: 1,
    findingsPath: "/work/findings.json",
    findings: [],
    dismissed: [],
    edits: {},
  });
  for (const resumeId of [undefined, "conv-1"]) {
    await svc.reviewStreamPort.launch(id, "review:" + id, resumeId);
    assert.deepEqual(launchInput, {
      provider: "claude",
      reviewId: id,
      cwd: "/work/review",
      model: "sonnet",
      effort: "high",
      resumeId,
      budgetUsd: 2,
      contextDirs: [],
      accountId: "default",
    });
  }
});

async function cappedTmuxReview(number: number) {
  const id = `team__repo__${number}`;
  const tmuxSession = `dsp-pr-team-repo-${number}`;
  await store.writeReviewSession({
    id,
    owner: "team",
    repo: "repo",
    number,
    author: "writer",
    isMine: false,
    repoPath: root,
    worktreePath: root,
    state: "live",
    tmuxSession,
    latestHeadSha: SHA,
    runs: [],
    posts: [],
  });
  await store.createReviewRun(id, {
    id: `mihx1a2b-0a1b${number}`,
    headSha: SHA,
    playbook: "check",
    model: "sonnet",
    effort: "high",
    capUsd: 1,
    status: "capped",
    startedAt: "2026-01-01T00:00:00Z",
    costAtStartUsd: 0,
    costUsd: 1,
    findingsPath: path.join(root, "findings.json"),
    findings: [],
    dismissed: [],
    edits: {},
  });
  return { id, tmuxSession };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function assertLiveChat(id: string) {
  const review = await svc.getReview(id);
  assert.equal(review.state, "live");
  assert.equal(review.stoppedReason, undefined);
  assert.equal(review.runtime, "stream");
  assert.equal(review.runs.at(-1)?.status, "running");
}

test("the tick keeps a review live if it moves to chat during the tmux check", async (t) => {
  const { id, tmuxSession } = await cappedTmuxReview(51);
  const checking = deferred();
  const moved = deferred();
  t.mock.method(tools, "hasSession", async (name: string) => {
    if (name !== tmuxSession) return true;
    checking.resolve();
    await moved.promise;
    return false;
  });
  const tick = svc.prReviewTick(false);
  await checking.promise;
  await svc.setCap(id, 2).finally(moved.resolve);
  await tick;
  await assertLiveChat(id);
});

test("the tick keeps a review live after tmux stops but before the move to chat ends", async (t) => {
  const { id, tmuxSession } = await cappedTmuxReview(52);
  const killedTmux = deferred();
  const checked = deferred();
  t.mock.method(
    doneStopTools,
    "kill",
    () => {
      killedTmux.resolve();
      return checked.promise;
    },
    { times: 1 },
  );
  t.mock.method(tools, "hasSession", (name: string) =>
    Promise.resolve(name !== tmuxSession),
  );
  const move = svc.setCap(id, 2);
  await killedTmux.promise;
  await svc.prReviewTick(false).finally(checked.resolve);
  await move;
  await assertLiveChat(id);
});

test("the tick refuses a cap change while it marks a missing tmux review as lost", async (t) => {
  const { id, tmuxSession } = await cappedTmuxReview(53);
  const stopping = deferred();
  const release = deferred();
  t.mock.method(tools, "hasSession", (name: string) =>
    Promise.resolve(name !== tmuxSession),
  );
  t.mock.method(
    doneStopTools,
    "kill",
    () => {
      stopping.resolve();
      return release.promise;
    },
    { times: 1 },
  );
  const tick = svc.prReviewTick(false);
  await stopping.promise;
  try {
    await assert.rejects(svc.setCap(id, 2), { code: "run-in-progress" });
  } finally {
    release.resolve();
    await tick;
  }
  const review = await svc.getReview(id);
  assert.equal(review.state, "stopped");
  assert.equal(review.stoppedReason, "lost");
});

test("the tick keeps the run active while the move to chat starts the stream", async (t) => {
  const { id } = await cappedTmuxReview(54);
  const sending = deferred();
  const release = deferred();
  t.mock.method(tools, "sendStream", async () => {
    sending.resolve();
    await release.promise;
    return "sent";
  });
  t.mock.method(tools, "streamAlive", (key: string) => key !== `review:${id}`);
  const move = svc.setCap(id, 2);
  await sending.promise;
  try {
    assert.equal((await svc.getReview(id)).runtime, "stream");
    await svc.prReviewTick(false);
  } finally {
    release.resolve();
    await move;
  }
  await assertLiveChat(id);
});

async function limitFixture(number: number) {
  const { id } = await seedLiveReview(number);
  const session = await svc.getReview(id);
  const run = { ...session.runs[0], status: "running" as const };
  const account = "11111111-1111-4111-8111-111111111111";
  await store.writeReviewSession({ ...session, claudeAccountId: account });
  await store.writeReviewRun(id, run);
  await svc.getReview(id);
  const key = "review:" + id;
  const port = svc.reviewStreamPort;
  const read = async () => (await store.readReviewSession(id))?.runs[0];
  return { id, key, run, port, read, account };
}
test("review limit records the account and clears on recovery or more work", async () => {
  const { id, key, port, read, account } = await limitFixture(191);
  for (const state of ["idle", "working", "api_error"] as const) {
    await port.setState(id, key, "usage_limit_wait");
    assert.equal((await read())?.limitedAccountId, account);
    assert.equal((await read())?.status, "waiting");
    await port.setState(id, key, state);
    assert.equal((await read())?.limitedAccountId, undefined);
  }
});
test("review limit survives the idle state of a child exit", async (t) => {
  const { id, key, port, read, account } = await limitFixture(192);
  await port.setState(id, key, "usage_limit_wait");
  t.mock.method(tools, "streamAlive", () => false);
  await Promise.all([
    port.exited!(id, key, true, "exit"),
    port.setState(id, key, "idle"),
  ]);
  assert.equal((await read())?.status, "failed");
  assert.equal((await read())?.limitedAccountId, account);
});
test("review limit clears when the findings file completes the run", async () => {
  const { id, key, port, read, run, account } = await limitFixture(193);
  await store.writeReviewRun(id, { ...run, limitedAccountId: account });
  await svc.getReview(id);
  fs.writeFileSync(run.findingsPath, findings());
  await port.setState(id, key, "usage_limit_wait");
  assert.equal((await read())?.status, "done");
  assert.equal((await read())?.limitedAccountId, undefined);
});
test("a review keeps unknown fields after a context change", async () => {
  const id = "team__repo__998";
  const row = {
    id,
    owner: "team",
    repo: "repo",
    number: 998,
    author: "writer",
    isMine: false,
    repoPath: "/work/repo",
    worktreePath: "/work/review",
    state: "live" as const,
    runtime: "stream" as const,
    latestHeadSha: "a",
    runs: [],
    posts: [],
    extra: "keep",
  };
  await store.writeReviewSession(row);
  const old = await svc.getReview(id);
  const { sessionProvider } = await import("../../../shared/active-session.js");

  assert.equal(sessionProvider(old), "claude");

  await svc.reviewStreamPort.setContextMax(id, "review:" + id, 123);
  const saved = await store.readReviewSession(id);
  assert.equal(saved?.contextMax, 123);
  assert.equal(Reflect.get(saved, "extra"), "keep");
});

test("a review stores its provider before launch and rejects an unknown provider", async (t) => {
  t.mock.method(tools, "loadPlaybooks", replacementPlaybooks);
  t.mock.method(tools, "waitForMemory", () =>
    Promise.resolve({
      ok: false,
      reason: "low memory",
    }),
  );
  const { id } = await svc.startReview({ ...start, number: 997 });
  await waitFor(
    async () => (await svc.getReview(id)).state === "stopped",
    3000,
    "review stop",
  );
  const saved = await svc.getReview(id);
  assert.equal(saved.provider, "claude");
  await store.writeReviewSession({ ...saved, provider: "missing" });
  const { UnknownProviderError } =
    await import("../../modules/providers/index.js");
  await assert.rejects(svc.reviewModelState(id), UnknownProviderError);
});

test("review stream arguments put the budget after the optional resume id", () => {
  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ];
  for (const resumeId of [undefined, "conv-1"]) {
    assert.deepEqual(
      svc.reviewStreamArgs({ provider: "claude", resumeId, budgetUsd: 2 }),
      [
        ...args,
        ...(resumeId ? ["--resume", "conv-1"] : []),
        "--max-budget-usd",
        "2",
      ],
    );
  }
});
