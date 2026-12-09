import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { ReviewPayload } from "../../../shared/pr-review-payload.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const svc = await import("./pr-review-session.js");
const { doneStopTools } = await import("./done-stop.js");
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
let pane = "";
const pastes: { text: string; enter: boolean }[] = [];
const posted: ReviewPayload[] = [];
const killed: string[] = [];
const ttydKilled: string[] = [];
const removed: string[] = [];
let launchInput: Parameters<typeof tools.launch>[0] | undefined;
let live = true;

Object.assign(tools, {
  prState: () => Promise.resolve(pr),
  prFiles: () => Promise.resolve([{ filename: "src/a.ts", patch: PATCH }]),
  reviewComments: () => Promise.resolve([{ author: "x", body: "old note" }]),
  postReview: (_o: string, _r: string, _n: number, payload: ReviewPayload) => {
    posted.push(payload);
    return Promise.resolve({ url: "https://github.com/acme/api/pull/12#r1" });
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
    return Promise.resolve();
  },
  paste: (_t: string, text: string, enter: boolean) => {
    pastes.push({ text, enter });
    return Promise.resolve();
  },
  capturePane: () => Promise.resolve(pane),
  sendEscape: () => {
    pastes.push({ text: "<Escape>", enter: false });
    return Promise.resolve();
  },
  hasSession: () => Promise.resolve(live),
  ensureTtyd: () => Promise.resolve(7000),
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
  pastes.length = 0;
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
  assert.equal(await code(svc.startReview(start)), "pr-not-open");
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

test("start makes no card, launches claude in the PR worktree and pastes the kickoff", async () => {
  const session = await svc.startReview(start);
  assert.equal(session.state, "starting");
  assert.equal(session.tmuxSession, "dsp-pr-acme-api-12");
  assert.equal(session.worktreePath, path.join(root, "pr-acme-api-12"));
  await waitFor(
    async () => (await svc.getReview(ID)).state === "live",
    3000,
    "live",
  );
  assert.equal(launchInput?.cwd, path.join(root, "pr-acme-api-12"));
  assert.equal(
    launchInput?.ghConfigDir,
    path.join(env.dispatchDir, "reviews", ID, "gh-config"),
  );
  assert.deepEqual(fs.readdirSync(launchInput.ghConfigDir), []);
  const run = await lastRun();
  assert.equal(run.status, "running");
  const kickoff = pastes.at(-1)!;
  assert.equal(kickoff.enter, true);
  assert.ok(kickoff.text.startsWith("Review it.\n\n## Review context\n"));
  for (const part of [
    `Head commit: ${SHA}`,
    `Findings file: ${run.findingsPath}`,
    "1. Work only in this worktree.",
    "2. Never run git checkout, git switch, git stash or git reset in another directory.",
    "3. Never post to GitHub.",
  ]) {
    assert.ok(kickoff.text.includes(part), part);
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

test("ask pastes without Enter and recheck sends with Enter", async () => {
  const run = await lastRun();
  await svc.askAboutFinding(ID, run.id, "f1");
  assert.deepEqual(pastes.at(-1), {
    text: "About finding f1 at src/a.ts:2: ",
    enter: false,
  });
  await svc.recheckFinding(ID, run.id, "f2");
  assert.equal(pastes.at(-1)?.enter, true);
  assert.ok(pastes.at(-1)?.text.includes(`at head commit ${SHA}`));
  await assert.rejects(svc.askAboutFinding(ID, run.id, "nope"), {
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
  pr = { ...pr, headSha: SHA, state: "closed" };
  await assert.rejects(
    svc.postFindings(ID, { runId: run.id, findingIds: ["f1"] }),
    {
      code: "pr-not-open",
    },
  );
  pr = { ...pr, state: "open" };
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
  const req = { runId: run.id, findingIds: ["f1"], confirmId: "confirm-a1" };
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

test("a retry of one confirm after its post finished posts nothing, a new confirm posts", async () => {
  const run = await lastRun();
  const before = posted.length;
  const req = { runId: run.id, findingIds: ["f1"], confirmId: "confirm-c3" };
  const first = await svc.postFindings(ID, req);
  const retry = await svc.postFindings(ID, req);
  assert.equal(posted.length, before + 1);
  assert.equal(retry.id, first.id);
  await svc.postFindings(ID, { ...req, confirmId: "confirm-d4" });
  assert.equal(posted.length, before + 2);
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

test("run again moves to the new head, opens a new run and names the previous findings", async () => {
  const previous = await lastRun();
  const session = await svc.runAgain(ID);
  const run = session.runs.at(-1)!;
  assert.notEqual(run.id, previous.id);
  assert.equal(run.previousRunId, previous.id);
  assert.equal(run.headSha, NEW_SHA);
  assert.equal(run.status, "running");
  assert.equal(session.runs.length, 2);
  const text = pastes.at(-1)!.text;
  assert.ok(text.includes(`Previous head commit: ${SHA}`));
  assert.ok(text.includes(previous.findingsPath));
  assert.ok(text.includes(run.findingsPath));
  await assert.rejects(svc.runAgain(ID), { code: "run-in-progress" });
});

test("the tick stops the turn once at the cap and the cap route continues it", async () => {
  pane = "Opus 5.5 · high  │  ██████████  10%  76k/200k\nPR  │  $3.50\n";
  await svc.prReviewTick(false);
  let run = await lastRun();
  assert.equal(run.status, "capped");
  assert.equal(run.costUsd, 3.5);
  assert.deepEqual(pastes.at(-1), { text: "<Escape>", enter: false });
  await svc.prReviewTick(false);
  assert.equal(pastes.filter((p) => p.text === "<Escape>").length, 1);
  await assert.rejects(svc.setCap(ID, 3.5), {
    code: "cap-below-cost",
    status: 400,
  });
  assert.equal((await lastRun()).status, "capped");
  await svc.setCap(ID, 5);
  run = await lastRun();
  assert.equal(run.status, "running");
  assert.equal(run.capUsd, 5);
  assert.equal(pastes.at(-1)?.enter, true);
});

test("run again marks the new run failed when the paste fails", async () => {
  const paste = tools.paste;
  const done = await lastRun();
  fs.writeFileSync(done.findingsPath, findings({ headSha: NEW_SHA }));
  await waitFor(async () => (await lastRun()).status === "done", 3000, "done");
  tools.paste = () => Promise.reject(new Error("tmux gone"));
  await assert.rejects(svc.runAgain(ID), /tmux gone/);
  tools.paste = paste;
  const failed = await lastRun();
  assert.equal(failed.status, "failed");
  assert.match(failed.error ?? "", /tmux gone/);
  assert.equal((await svc.runAgain(ID)).runs.at(-1)?.status, "running");
});

test("the terminal path is the session's tmux name", async () => {
  assert.deepEqual(await svc.openTerminal(ID), {
    path: "/sessions/dsp-pr-acme-api-12/terminal",
  });
});

test("a merged PR stops the session and removes its worktree", async () => {
  pr = { ...pr, state: "merged" };
  await svc.prReviewTick(true);
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "merged");
  assert.equal(session.runs.at(-1)?.status, "stopped");
  assert.ok(killed.includes("dsp-pr-acme-api-12"));
  assert.ok(ttydKilled.includes("dsp-pr-acme-api-12"));
  assert.deepEqual(removed, [path.join(root, "pr-acme-api-12")]);
  pr = { ...pr, state: "open" };
});

test("at boot a session whose tmux is gone becomes stopped with reason lost", async () => {
  await svc.startReview(start);
  await waitFor(
    async () => (await svc.getReview(ID)).state === "live",
    3000,
    "live",
  );
  live = false;
  await svc.resumeReviewsAtBoot();
  const session = await svc.getReview(ID);
  assert.equal(session.state, "stopped");
  assert.equal(session.stoppedReason, "lost");
  assert.equal(ttydKilled.at(-1), "dsp-pr-acme-api-12");
  assert.equal(session.runs.length, 5);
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

test("a stop during launch kills the new tmux session and pastes no kickoff", async () => {
  live = true;
  const launchTool = tools.launch;
  tools.launch = async () => {
    await svc.stopReview(ID, "user");
  };
  const kills = killed.length;
  await svc.startReview(start);
  await waitFor(
    () => Promise.resolve(killed.length === kills + 3),
    3000,
    "kill after launch",
  );
  tools.launch = launchTool;
  assert.deepEqual(pastes, []);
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
