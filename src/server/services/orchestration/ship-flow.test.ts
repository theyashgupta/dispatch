import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { startedGroup } from "../../test-support/group-fixtures.js";
import {
  setGhScenario,
  writeFakeGh,
  type FakeGhScenario,
} from "../../test-support/fake-gh.js";
import {
  DEFAULT_BOARD_KEY,
  DEFAULT_CHECK_COMMAND,
  parseBoardKey,
} from "../../../shared/board-key.js";
import type {
  BoardKey,
  BoardPolicy,
  Card,
  LoopProgress,
  LoopUnitStatus,
  ShipBranchState,
  ShipFlow,
} from "../../../shared/types.js";
import type { HttpError } from "../domain/errors.js";
import { buildLoopProgress } from "../domain/loop-progress.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { run } = await import("../../adapters/exec.js");
const { gitOutput, pushToBranch, pushToMain, shipStack, SHIP_IDENTITY } =
  await import("../../test-support/git-fixtures.js");
const { setOrchestrationConfig } = await import("../infra/config-holder.js");
const { doneStopTools } = await import("./done-stop.js");
const {
  resumeShipFlows,
  runCheck,
  shipTools,
  startShip: startShipFlow,
} = await import("./ship-flow.js");

const SBX = parseBoardKey("SBX") as BoardKey;
const ME = SHIP_IDENTITY;
const doneStops: string[] = [];
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: (tmuxSession: string | undefined) => {
    doneStops.push(tmuxSession ?? "");
    return Promise.resolve();
  },
  terminate: () => Promise.resolve(),
});
const SPECS = "test/ship-specs";
const DIFF_ARGS = [
  "-c",
  "color.ui=never",
  "-c",
  "color.diff=never",
  "-c",
  "diff.noprefix=false",
  "-c",
  "diff.srcPrefix=a/",
  "-c",
  "diff.dstPrefix=b/",
  "-c",
  "core.quotePath=false",
  "diff",
  "-".repeat(2) + "no-ext-diff",
];
const CALLER = { boardKey: SBX, orchestratorId: "orc-sbx" };
const roots: string[] = [];

setOrchestrationConfig({ linearApiKey: "" });
await store.load();
await store.createBoard({
  key: SBX,
  name: "Sandbox",
  workspaceRoot: "/sbx/sessions",
  repositories: [],
  linearTeamKeys: [],
});

interface Call {
  cmd: string;
  args: string[];
  opts: { timeout?: number; maxBuffer?: number };
}
const calls: Call[] = [];
const afterCall: { hook: (call: Call) => Promise<void> } = {
  hook: () => Promise.resolve(),
};
const realSendInput = shipTools.sendInput;
const realSessionMergeWaitMs = shipTools.sessionMergeWaitMs;
shipTools.pollMs = 50;
shipTools.headPollMs = 10;
shipTools.run = async (cmd, args, opts) => {
  const call = { cmd, args: [...args], opts: { ...opts } };
  calls.push(call);
  const out = await run(cmd, args, opts);
  await afterCall.hook(call);
  return out;
};

after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  env.cleanup();
});

async function setPolicy(patch: Partial<BoardPolicy>): Promise<void> {
  await store.setBoardPolicy(SBX, { ...store.getBoard(SBX)!.policy, ...patch });
}

beforeEach(() => {
  shipTools.sendInput = realSendInput;
  shipTools.sessionMergeWaitMs = realSessionMergeWaitMs;
  return setPolicy({ shipRights: "merge" });
});

function progress(
  statuses: LoopUnitStatus[],
  engine: LoopProgress["engine"] = null,
  completion: LoopProgress["completion"] = "complete",
): LoopProgress {
  return {
    slug: "ship",
    roadmapFile: "units.md",
    units: statuses.map((status, i) => ({
      number: i + 1,
      ticket: null,
      title: `unit ${i + 1}`,
      status,
      statusText: status,
      branch: `unit-${i + 1}`,
      commit: null,
      prdPath: null,
      phaseTotal: null,
      phases: [],
    })),
    engine,
    completion,
    summary: {
      unitsDone: statuses.length,
      unitsTotal: statuses.length,
      currentUnit: null,
      currentPhase: null,
      lastGate: null,
    },
    warnings: [],
    readAt: "2026-10-07T00:00:00.000Z",
  };
}

interface Stack {
  card: Card;
  repo: string;
  bare: string;
  worktree: string;
  ghLog: string;
  ghScenario: string;
}

/** A fresh stack repository, the fake gh on PATH and a finished SBX group card that names it. */
async function newStack(
  opts: { checkCommand?: string; scenario?: FakeGhScenario } = {},
): Promise<Stack> {
  const { root, repo, ws, bare, worktree } = await shipStack();
  roots.push(root);
  await store.updateBoard(SBX, {
    repositories: [
      {
        path: repo,
        baseBranch: "main",
        checkCommand: opts.checkCommand ?? "git status",
      },
    ],
  });
  const { g } = await startedGroup(store, {
    board: SBX,
    workspacePath: ws,
    repos: [{ path: repo, base: "main" }],
  });
  await store.setLoopProgress(
    g.id,
    progress(["built, awaiting /ship", "shipped"]),
  );
  const gh = writeFakeGh(env.binDir, root);
  setGhScenario(gh.scenario, opts.scenario ?? { checks: "pass" });
  calls.length = 0;
  afterCall.hook = () => Promise.resolve();
  return {
    card: store.getCard(g.id)!,
    repo,
    bare,
    worktree,
    ghLog: gh.log,
    ghScenario: gh.scenario,
  };
}

const branchInput = (name: string) => ({
  name,
  title: `feat: ${name}`,
  body: `What: ${name}\nWhy: ship\nHow: tests`,
});

function startShip(stack: Stack, names: string[]): Promise<ShipFlow> {
  return startShipFlow(CALLER, store.getCard(stack.card.id)!, {
    repository: stack.repo,
    branches: names.map(branchInput),
  });
}

async function finished(card: Card): Promise<ShipFlow> {
  await waitFor(
    () =>
      Promise.resolve(store.getCard(card.id)?.shipFlow?.state !== "running"),
    30_000,
    "ship flow end",
  );
  return store.getCard(card.id)!.shipFlow!;
}

function ghCalls(stack: Stack): string[][] {
  if (!fs.existsSync(stack.ghLog)) return [];
  return fs
    .readFileSync(stack.ghLog, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as string[]);
}

/**
 * Assert the call log is safe and bounded.
 *
 * @remarks No rebase, no force, a push only of a commit to the ref of a branch, a checkout with the
 * no-guess option and the separator, diffs with fixed settings, a time limit and a 64 MiB buffer on
 * every call, and a local origin.
 */
async function assertSafeCalls(stack: Stack): Promise<void> {
  assert.ok(calls.length > 0);
  for (const { cmd, args, opts } of calls) {
    const line = `${cmd} ${args.join(" ")}`;
    assert.equal(args.includes("rebase"), false, line);
    assert.equal(
      args.some((a) => a.startsWith("-".repeat(2) + "force") || a === "-f"),
      false,
      line,
    );
    assert.equal(opts.maxBuffer, 64 * 1024 * 1024, line);
    const network =
      cmd === "git" && (args[0] === "push" || args[0] === "fetch");
    const timeout =
      cmd === "env" ? 5400_000 + 30 * 60_000 : network ? 300_000 : 120_000;
    assert.equal(opts.timeout, timeout, line);
    if (cmd === "git" && args[0] === "push") {
      assert.equal(args.length, 4, line);
      assert.deepEqual(args.slice(0, 3), ["push", "-u", "origin"]);
      assert.match(args[3] ?? "", /^[0-9a-f]{40}:refs\/heads\/[^:]+$/);
    }
    if (cmd === "git" && args[0] === "checkout") {
      assert.equal(args.length, 4, line);
      assert.equal(args[1], "-".repeat(2) + "no-guess", line);
      assert.equal(args[3], "-".repeat(2), line);
    }
    if (cmd === "git" && args.includes("diff")) {
      assert.deepEqual(args.slice(0, DIFF_ARGS.length), DIFF_ARGS, line);
    }
  }
  const url = await gitOutput(stack.worktree, "remote", "get-url", "origin");
  assert.equal(fs.realpathSync(url), fs.realpathSync(stack.bare));
}

void test("startShip refuses each failed precondition and writes no flow", async () => {
  const stack = await newStack();
  const id = stack.card.id;
  const refused = async (
    status: number,
    code: string,
    reason?: string,
    card: Card = store.getCard(id)!,
    repository = stack.repo,
  ) => {
    await assert.rejects(
      startShipFlow(CALLER, card, {
        repository,
        branches: [branchInput("unit-1")],
      }),
      (err: HttpError) => {
        assert.equal(err.status, status);
        assert.equal(err.code, code);
        if (reason !== undefined) assert.equal(err.details?.reason, reason);
        return true;
      },
    );
    assert.equal(store.getCard(card.id)?.shipFlow, undefined);
  };
  const plain = await store.createLocalCard(SBX, "plain", "");
  await refused(400, "not-group-card", undefined, plain);

  await setPolicy({ shipRights: "none" });
  try {
    await refused(403, "policy-refused", "ship rights are none");
  } finally {
    await setPolicy({ shipRights: "merge" });
  }

  await refused(
    400,
    "unknown-repository",
    undefined,
    undefined,
    "/tmp/elsewhere",
  );

  await store.setLoopProgress(
    id,
    progress(["built, awaiting /ship", "in progress"]),
  );
  await refused(409, "loop-not-finished");
  await store.setLoopProgress(id, progress([]));
  await refused(409, "card-not-done");

  const engine = {
    active: true,
    iteration: 3,
    sessionId: null,
    handoffPending: false,
    startedAt: null,
    closed: false,
  };
  await store.setLoopProgress(id, progress(["shipped"], engine));
  await refused(409, "engine-not-closed");
  await store.setLoopProgress(
    id,
    progress(["shipped"], { ...engine, closed: true }),
  );

  const dep = await startedGroup(store, { board: SBX });
  await store.setGroupQueue(id, { startQueued: false, dependsOn: [dep.g.id] });
  await refused(409, "dependency-not-merged", dep.g.id);
  await store.setGroupQueue(id, { startQueued: false, dependsOn: [] });

  const other = await startedGroup(store, { board: SBX });
  const running: ShipFlow = {
    state: "running",
    rights: "merge",
    repository: stack.repo,
    repo: null,
    orchestratorId: "orc-sbx",
    identity: ME,
    branches: [],
    failedStep: null,
    reason: null,
    decisionId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  await store.setShipFlow(other.g.id, running);
  await refused(409, "ship-flow-running");
  await store.setShipFlow(other.g.id, { ...running, state: "stopped" });
  assert.deepEqual(calls, []);
});

let markerCount = 0;

/** The stack card as a group with no loop progress, moved to `column` by a status marker. */
async function noLoopCard(
  stack: Stack,
  column: "agent_done" | "needs_input" = "agent_done",
): Promise<Card> {
  markerCount += 1;
  await store.applyMarker(
    stack.card.id,
    undefined,
    column,
    undefined,
    `marker-${markerCount}`,
    column === "agent_done" ? "status_agent_done" : "status_needs_input",
  );
  const card = store.getCard(stack.card.id)!;
  delete card.loopProgress;
  return card;
}

async function refusedCard(
  card: Card,
  stack: Stack,
  name: string,
  status: number,
  code: string,
  branch?: string,
): Promise<void> {
  await assert.rejects(
    startShipFlow(CALLER, card, {
      repository: stack.repo,
      branches: [branchInput(name)],
    }),
    (err: HttpError) => {
      assert.equal(err.status, status, name);
      assert.equal(err.code, code, name);
      assert.equal(err.details?.branch, branch);
      return true;
    },
  );
  assert.equal(store.getCard(card.id)?.shipFlow, undefined);
}

void test("startShip refuses a group with no loop progress outside Agent done and makes no git call", async () => {
  const stack = await newStack();
  const inProgress = { ...store.getCard(stack.card.id)! };
  delete inProgress.loopProgress;
  const zeroUnits = { ...inProgress, loopProgress: progress([]) };
  for (const card of [inProgress, zeroUnits]) {
    await refusedCard(card, stack, "unit-1", 409, "card-not-done");
  }
  const waiting = await noLoopCard(stack, "needs_input");
  await refusedCard(waiting, stack, "unit-1", 409, "card-not-done");
  assert.deepEqual(calls, []);
});

void test("startShip refuses a Done card as already-shipped with the PR number it carries and makes no git call", async () => {
  const stack = await newStack();
  const done = { ...(await noLoopCard(stack)), column: "done" as const };
  await storeRunning(stack, { pr: 42 });
  const flow = { ...store.getCard(done.id)!.shipFlow!, state: "done" as const };
  await store.setShipFlow(done.id, flow);
  const cases: [Card, number | undefined][] = [
    [done, undefined],
    [{ ...done, shipFlow: flow }, 42],
  ];
  for (const [card, pr] of cases) {
    await assert.rejects(
      startShipFlow(CALLER, card, {
        repository: stack.repo,
        branches: [branchInput("unit-1")],
      }),
      (err: HttpError) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, "already-shipped");
        assert.equal(err.details?.pr, pr);
        return true;
      },
    );
  }
  assert.deepEqual(calls, []);
});

void test("startShip passes the branch check for the card branch, else the identifier, and stops at branch-not-ahead", async () => {
  const stack = await newStack();
  await store.setCardWorkspace(stack.card.id, {
    folder: path.dirname(stack.worktree),
    repos: [{ path: stack.repo, base: "unit-2" }],
  });
  const card = await noLoopCard(stack);
  const session = card.sessions?.[0] as NonNullable<Card["sessions"]>[number];
  card.branch = "unit-1";
  session.branch = "group-work";
  await refusedCard(card, stack, "unit-1", 409, "branch-not-ahead", "unit-1");
  await refusedCard(
    card,
    stack,
    "group-work",
    400,
    "invalid-branch-name",
    "group-work",
  );
  await refusedCard(
    card,
    stack,
    "test/ship-specs",
    400,
    "invalid-branch-name",
    "test/ship-specs",
  );
  delete card.branch;
  Object.assign(card, { identifier: "unit-1" });
  await refusedCard(card, stack, "unit-1", 409, "branch-not-ahead", "unit-1");
  await refusedCard(
    card,
    stack,
    "group-work",
    400,
    "invalid-branch-name",
    "group-work",
  );
});

void test("startShip answers engine-not-closed for an active engine with zero units and for an engine file in the session root", async () => {
  const stack = await newStack();
  const card = await noLoopCard(stack);
  card.branch = "unit-1";
  const engine = {
    active: true,
    iteration: 1,
    sessionId: null,
    handoffPending: false,
    startedAt: null,
    closed: false,
  };
  card.loopProgress = progress([], engine);
  await refusedCard(card, stack, "unit-1", 409, "engine-not-closed");
  delete card.loopProgress;
  const root = card.workspacePath as string;
  fs.mkdirSync(path.join(root, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(root, ".claude", "ralph-loop.local.md"), "---\n");
  await refusedCard(card, stack, "unit-1", 409, "engine-not-closed");
  assert.deepEqual(calls, []);
});

void test("startShip counts ahead against origin when it is ahead of a stale local base", async () => {
  const stack = await newStack();
  const card = await noLoopCard(stack);
  await pushToMain(stack.bare, { "x.txt": "x\n" }, "main moves");
  await gitOutput(stack.repo, "fetch", "-q", "origin");
  await gitOutput(stack.repo, "branch", "cut-from-origin", "origin/main");
  card.branch = "cut-from-origin";
  await refusedCard(
    card,
    stack,
    "cut-from-origin",
    409,
    "branch-not-ahead",
    "cut-from-origin",
  );
});

void test("startShip refuses a base that is not a plain branch name or names no branch as unknown-base", async () => {
  const stack = await newStack();
  const card = await noLoopCard(stack);
  card.branch = "unit-1";
  for (const base of [
    "-".repeat(2) + "upload-pack=x",
    "",
    "no-such-base",
    "main^",
    "main..x",
  ]) {
    await store.setCardWorkspace(stack.card.id, {
      folder: path.dirname(stack.worktree),
      repos: [{ path: stack.repo, base }],
    });
    await refusedCard(card, stack, "unit-1", 409, "unknown-base", "unit-1");
  }
});

void test("startShip refuses a dirty worktree of a group with no loop progress before it reads the git identity", async () => {
  const stack = await newStack();
  const card = await noLoopCard(stack);
  const named = { ...card, branch: "unit-1" };
  const untracked = path.join(stack.worktree, "stray.txt");
  fs.writeFileSync(untracked, "x\n");
  calls.length = 0;
  await assert.rejects(
    startShipFlow(CALLER, named, {
      repository: stack.repo,
      branches: [branchInput("unit-1")],
    }),
    (err: HttpError) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, "worktree-dirty");
      return true;
    },
  );
  assert.equal(store.getCard(card.id)?.shipFlow, undefined);
  assert.equal(
    calls.some((c) => c.args[0] === "config" || c.args[0] === "push"),
    false,
  );
});

void test("startShip refuses a card with no workspace and a repository with no git identity", async () => {
  const stack = await newStack();
  const card = store.getCard(stack.card.id)!;
  const input = { repository: stack.repo, branches: [branchInput("unit-1")] };
  const refused = (target: Card, code: string) =>
    assert.rejects(startShipFlow(CALLER, target, input), (err: HttpError) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, code);
      return true;
    });

  const unplaced = { ...card };
  delete unplaced.workspacePath;
  await refused(unplaced, "no-workspace");
  assert.equal(calls.length, 0);

  await gitOutput(stack.repo, "config", "--unset", "user.name");
  await gitOutput(stack.repo, "config", "--unset", "user.email");
  await refused(card, "no-git-identity");
  assert.equal(store.getCard(card.id)?.shipFlow, undefined);
  assert.ok(calls.every((c) => c.args[0] !== "push"));
});

function groupStatesOf(cardId: string) {
  return store
    .listOrchestrationEvents(SBX, 0, 1000)
    .filter((e) => e.cardId === cardId && e.kind === "group_state")
    .map((e) => e.data.state);
}

function decisionsOf(cardId: string) {
  return store
    .listDecisionItems(SBX, "open")
    .filter((d) => d.cardId === cardId);
}

void test("with merge rights a two unit stack and its specs branch ship in order and the card moves to Done", async () => {
  const stack = await newStack();
  const started = await startShip(stack, ["unit-1", "unit-2", SPECS]);
  assert.equal(started.state, "running");
  assert.deepEqual(started.identity, ME);
  assert.deepEqual(
    started.branches.map((b) => b.state),
    ["queued", "queued", "queued"],
  );
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.notEqual(flow.finishedAt, null);
  assert.deepEqual(
    flow.branches.map((b) => [
      b.name,
      b.state,
      b.pr,
      b.checks,
      b.identity,
      b.admin,
    ]),
    [
      ["unit-1", "merged", 1, "passed", "passed", false],
      ["unit-2", "merged", 2, "passed", "passed", false],
      [SPECS, "merged", 3, "passed", "passed", false],
    ],
  );
  const gh = ghCalls(stack);
  assert.deepEqual(
    gh.filter((a) => a[1] === "create").map((a) => a[a.indexOf("--head") + 1]),
    ["unit-1", "unit-2", SPECS],
  );
  assert.deepEqual(
    gh.filter((a) => a[1] === "merge"),
    [1, 2, 3].map((n, i) => [
      "pr",
      "merge",
      String(n),
      "--squash",
      "--subject",
      `feat: ${["unit-1", "unit-2", SPECS][i]} (#${n})`,
      "--body",
      "",
      "-".repeat(2) + "match-head-commit",
      flow.branches[i]?.checked,
    ]),
  );
  const pushes = calls.filter((c) => c.cmd === "git" && c.args[0] === "push");
  assert.deepEqual(
    pushes.map((c) => c.args[3]),
    flow.branches.map((b) => `${b.checked}:refs/heads/${b.name}`),
  );
  assert.ok(flow.branches.every((b) => /^[0-9a-f]{40}$/.test(b.checked ?? "")));
  assert.equal(flow.repo, null);
  assert.ok(gh.every((a) => !a.includes("-".repeat(2) + "repo")));
  const log = (
    await gitOutput(stack.bare, "log", "--format=%an|%s", "main")
  ).split("\n");
  assert.deepEqual(log.slice(0, 3), [
    `Ship Bot|feat: ${SPECS} (#3)`,
    "Ship Bot|feat: unit-2 (#2)",
    "Ship Bot|feat: unit-1 (#1)",
  ]);
  await waitFor(
    () => Promise.resolve(store.getCard(stack.card.id)?.column === "done"),
    5000,
    "card in Done",
  );
  await waitFor(
    () => Promise.resolve(doneStops.includes(`dsp-${stack.card.id}`)),
    5000,
    "the stop of the shipped group session",
  );
  assert.equal(decisionsOf(stack.card.id).length, 0);
  assert.deepEqual(groupStatesOf(stack.card.id), ["shipped"]);
  await assertSafeCalls(stack);
  const checkRuns = calls.filter((c) => c.cmd === "env");
  assert.equal(checkRuns.length, 3);
  assert.deepEqual(checkRuns[0]?.args, [
    "-u",
    "NODE_ENV",
    "DISPATCH_CHECK_WAIT_SECONDS=5400",
    "DISPATCH_CHECK_CLASS=ship",
    "git",
    "status",
  ]);
});

void test("startShip starts a flow for a card in Agent done with a closed engine and a released session", async () => {
  const stack = await newStack();
  const id = stack.card.id;
  await store.setLoopProgress(
    id,
    progress(["built, awaiting /ship"], {
      active: true,
      iteration: 3,
      sessionId: null,
      handoffPending: false,
      startedAt: null,
      closed: true,
    }),
  );
  await store.applyMarker(
    id,
    undefined,
    "agent_done",
    undefined,
    "marker-released",
    "status_agent_done",
  );
  const sessionId = store.getCard(id)?.activeSessionId ?? "";
  assert.equal(
    await store.setSessionStateIfSession(id, sessionId, "released"),
    true,
  );
  const released = store.getCard(id)!;
  assert.equal(released.column, "agent_done");
  assert.equal(
    released.sessions?.find((s) => s.id === sessionId)?.state,
    "released",
  );
  const started = await startShip(stack, ["unit-1"]);
  assert.equal(started.state, "running");
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.state]),
    [["unit-1", "merged"]],
  );
});

void test("startShip ships loop unit branches that only the unit Status line names", async () => {
  const stack = await newStack();
  const names = [
    "feat/LOCAL-131-unit-1-dashboards-dropdown",
    "feat/LOCAL-132-unit-2-remove-sessions",
  ];
  await gitOutput(stack.worktree, "branch", names[0], "unit-1");
  await gitOutput(stack.worktree, "branch", names[1], "unit-2");
  const built = buildLoopProgress({
    slug: "s",
    roadmapFile: "units.md",
    readAt: "2026-10-06T12:00:00.000Z",
    roadmapText:
      `### Unit 1: Dashboards dropdown\n- **Status:** built, awaiting /ship (branch \`${names[0]}\`, 8073bafe, 676d3279)\n` +
      `### Unit 2: Remove sessions\n- **Status:** built, awaiting /ship (branch \`${names[1]}\`, 8073bafe, 676d3279)\n`,
    progressText:
      "Ledger of slug s\n\n## Unit statuses\n- Unit 1: committed 048f1d0d\n- Unit 2: committed 5755e79d\n",
    engine: null,
    files: new Map(),
    refused: new Set(),
    warnings: [],
  });
  await store.setLoopProgress(stack.card.id, built);
  const started = await startShip(stack, names);
  assert.equal(started.state, "running");
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  const gh = ghCalls(stack);
  assert.deepEqual(
    gh.filter((a) => a[1] === "create").map((a) => a[a.indexOf("--head") + 1]),
    names,
  );
});

void test("with open_prs rights the flow waits for the user merge and leaves the card in place", async () => {
  await setPolicy({ shipRights: "open_prs" });
  try {
    const stack = await newStack({
      scenario: { checks: "pending", pendingPolls: 2, userMergesAfterPolls: 3 },
    });
    const seen = new Set<string>();
    afterCall.hook = () => {
      for (const b of store.getCard(stack.card.id)?.shipFlow?.branches ?? []) {
        seen.add(b.state);
      }
      return Promise.resolve();
    };
    const started = await startShip(stack, ["unit-1"]);
    assert.equal(started.rights, "open_prs");
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", flow.reason ?? "");
    assert.equal(flow.branches[0]?.identity, "passed");
    assert.ok(seen.has("waiting_checks"));
    assert.ok(seen.has("waiting_merge"));
    const gh = ghCalls(stack);
    assert.equal(gh.filter((a) => a[1] === "merge").length, 0);
    assert.equal(
      gh.filter((a) => a[1] === "view" && a[4] === "state,statusCheckRollup")
        .length,
      3,
    );
    assert.equal(
      gh.filter((a) => a[1] === "view" && a[4] === "state").length,
      3,
    );
    assert.equal(store.getCard(stack.card.id)?.column, "in_progress");
    await assertSafeCalls(stack);
  } finally {
    await setPolicy({ shipRights: "merge" });
  }
});

void test("a wrong author merge stops at verifying with a decision item and later branches stay queued", async () => {
  const stack = await newStack({
    scenario: {
      checks: "pass",
      author: { name: "Web Flow", email: "noreply@example.com" },
    },
  });
  await startShip(stack, ["unit-1", "unit-2", SPECS]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "verifying");
  assert.equal(
    flow.reason,
    "author Web Flow <noreply@example.com> is not Ship Bot <ship@example.com>",
  );
  assert.deepEqual(
    flow.branches.map((b) => [b.state, b.identity]),
    [
      ["failed", "failed"],
      ["queued", null],
      ["queued", null],
    ],
  );
  const [item, ...rest] = decisionsOf(stack.card.id);
  assert.equal(rest.length, 0);
  assert.equal(item?.id, flow.decisionId);
  assert.equal(item?.kind, "ship_failure");
  assert.equal(item?.orchestratorId, "orc-sbx");
  assert.equal(item?.recommendedOptionId, "retry");
  assert.deepEqual(
    item?.options.map((o) => o.id),
    ["retry", "stop"],
  );
  assert.equal(
    item?.question,
    `Ship stopped at verifying on unit-1: ${flow.reason}`,
  );
  assert.equal(ghCalls(stack).filter((a) => a[1] === "create").length, 1);
  assert.equal(store.getCard(stack.card.id)?.column, "in_progress");
  await assertSafeCalls(stack);
});

void test("a Co-Authored-By line on the merged commit stops at verifying", async () => {
  const stack = await newStack({
    scenario: { checks: "pass", coAuthor: true },
  });
  await startShip(stack, ["unit-1", "unit-2", SPECS]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "verifying");
  assert.equal(flow.reason, "commit has a Co-Authored-By line");
  assert.deepEqual(
    flow.branches.map((b) => [b.state, b.identity]),
    [
      ["failed", "failed"],
      ["queued", null],
      ["queued", null],
    ],
  );
  const [item, ...rest] = decisionsOf(stack.card.id);
  assert.equal(rest.length, 0);
  assert.equal(item?.id, flow.decisionId);
  assert.equal(item?.kind, "ship_failure");
  assert.equal(ghCalls(stack).filter((a) => a[1] === "create").length, 1);
  await assertSafeCalls(stack);
});

void test("a failing check command stops at checking before any push", async () => {
  const stack = await newStack({ checkCommand: "node -e process.exit(3)" });
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "checking");
  assert.match(flow.reason ?? "", /^check command failed/);
  assert.deepEqual(
    flow.branches.map((b) => b.state),
    ["failed", "queued"],
  );
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    false,
  );
  assert.deepEqual(ghCalls(stack), []);
  assert.equal(decisionsOf(stack.card.id).length, 1);
  assert.deepEqual(groupStatesOf(stack.card.id), ["ship_stopped"]);
});

void test("a failing check stores the step, the exit code and the failing test in the flow, the decision and the group state", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-check-"));
  roots.push(dir);
  const script = path.join(dir, "check.mjs");
  fs.writeFileSync(
    script,
    [
      'process.stderr.write("[boundaries][warning]: legacy selector\\n");',
      'process.stdout.write("> @acme/app@1.0.0 test\\n");',
      'process.stdout.write("not ok 1 - the real failure\\n");',
      "process.exitCode = 3;",
    ].join("\n"),
  );
  const stack = await newStack({ checkCommand: `node ${script}` });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "checking");
  const reason = flow.reason ?? "";
  assert.match(reason, /step test/);
  assert.match(reason, /exit code 3/);
  assert.match(reason, /not ok 1 - the real failure/);
  const [item] = decisionsOf(stack.card.id);
  assert.equal(item?.kind, "ship_failure");
  assert.ok(item?.question.includes(reason));
  const stopped = store
    .listOrchestrationEvents(SBX, 0, 1000)
    .filter(
      (e) =>
        e.cardId === stack.card.id &&
        e.kind === "group_state" &&
        e.data.state === "ship_stopped",
    )
    .at(-1);
  assert.equal(stopped?.data.reason, reason);
});

void test("a signature rule refusal merges once more as admin and records it", async () => {
  const stack = await newStack({
    scenario: { checks: "pass", signatureBlock: true },
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.branches[0]?.admin, true);
  const merges = ghCalls(stack).filter((a) => a[1] === "merge");
  assert.equal(merges.length, 2);
  assert.equal(merges[0]?.includes("--admin"), false);
  assert.equal(merges[1]?.at(-1), "--admin");
  await assertSafeCalls(stack);
});

void test("failed PR checks stop the flow at waiting_checks", async () => {
  const stack = await newStack({ scenario: { checks: "fail" } });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.failedStep, "waiting_checks");
  assert.equal(flow.branches[0]?.checks, "failed");
  assert.equal(
    ghCalls(stack).some((a) => a[1] === "merge"),
    false,
  );
});

/**
 * A check command outside every worktree that counts its runs and can fail its first run.
 */
function countingCheck(failFirst = false): {
  command: string;
  runs: () => number;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-check-"));
  roots.push(dir);
  const script = path.join(dir, "check.js");
  const count = path.join(dir, "count.txt");
  fs.writeFileSync(
    script,
    [
      `const fs = require("node:fs");`,
      `const seen = fs.existsSync(${JSON.stringify(count)}) && fs.readFileSync(${JSON.stringify(count)}, "utf8") !== "";`,
      `fs.appendFileSync(${JSON.stringify(count)}, "x\\n");`,
      `process.exit(${failFirst ? "seen ? 0 : 1" : "0"});`,
    ].join("\n"),
  );
  return {
    command: `node ${script}`,
    runs: () =>
      fs.existsSync(count)
        ? fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length
        : 0,
  };
}

async function retryAfterFailedPrChecks(
  stack: Stack,
  between: () => Promise<void> = () => Promise.resolve(),
): Promise<ShipFlow> {
  await startShip(stack, ["unit-1"]);
  const first = await finished(stack.card);
  assert.equal(first.failedStep, "waiting_checks");
  await between();
  setGhScenario(stack.ghScenario, { checks: "pass" });
  await startShip(stack, ["unit-1"]);
  return finished(stack.card);
}

void test("a retry on the merged tip whose check passed skips the check command and records the skip", async () => {
  const check = countingCheck();
  const stack = await newStack({
    checkCommand: check.command,
    scenario: { checks: "fail" },
  });
  const flow = await retryAfterFailedPrChecks(stack);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), 1);
  assert.equal(flow.branches[0]?.checkSkipped, true);
  assert.equal(flow.branches[0]?.passed, flow.branches[0]?.checked);
  const gh = ghCalls(stack);
  assert.equal(gh.filter((a) => a[1] === "create").length, 1);
  assert.deepEqual(
    gh.filter((a) => a[1] === "merge").map((a) => a[2]),
    [String(flow.branches[0]?.pr)],
  );
  assert.deepEqual(groupStatesOf(stack.card.id), [
    "ship_stopped",
    "ship_check_skipped",
    "shipped",
  ]);
});

void test("a retry after a new commit on the branch runs the check again", async () => {
  const check = countingCheck();
  const stack = await newStack({
    checkCommand: check.command,
    scenario: { checks: "fail" },
  });
  const flow = await retryAfterFailedPrChecks(stack, async () => {
    const inTree = (...args: string[]) => gitOutput(stack.worktree, ...args);
    await inTree("checkout", "-q", "unit-1");
    fs.writeFileSync(path.join(stack.worktree, "extra.txt"), "more\n");
    await inTree("add", "-A");
    await inTree("commit", "-qm", "more work");
    await inTree("checkout", "-q", "group-work");
  });
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), 2);
  assert.equal(flow.branches[0]?.checkSkipped, false);
  assert.equal(
    groupStatesOf(stack.card.id).includes("ship_check_skipped"),
    false,
  );
});

void test("a retry on a new merge commit with the same tree skips the check command", async () => {
  const check = countingCheck();
  const stack = await newStack({
    checkCommand: check.command,
    scenario: { checks: "fail" },
  });
  await startShip(stack, ["unit-1"]);
  const first = await finished(stack.card);
  assert.equal(first.failedStep, "waiting_checks");
  assert.equal(check.runs(), 1);
  await pushToMain(stack.bare, { "a.txt": "unit-1\n" }, "feat: unit-1 (#1)");
  setGhScenario(stack.ghScenario, { checks: "pass" });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  const before = first.branches[0].checked!;
  const after = flow.branches[0].checked!;
  assert.notEqual(after, before);
  const treeOf = (c: string) =>
    gitOutput(stack.worktree, "rev-parse", `${c}^{tree}`);
  assert.equal(await treeOf(after), await treeOf(before));
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), 1);
  assert.equal(flow.branches[0]?.checkSkipped, true);
  assert.equal(
    groupStatesOf(stack.card.id).filter((s) => s === "ship_check_skipped")
      .length,
    1,
  );
});

void test("a resumed flow whose passed commit is the checked commit still runs the check on a dirty worktree", async () => {
  const check = countingCheck();
  const stack = await newStack({ checkCommand: check.command });
  await gitOutput(stack.worktree, "checkout", "-q", "unit-1");
  const head = await gitOutput(stack.worktree, "rev-parse", "HEAD");
  const leftover = path.join(stack.worktree, "scratch.txt");
  fs.writeFileSync(leftover, "left behind\n");
  await storeRunning(stack, {
    state: "checking",
    tip: head,
    checked: head,
    passed: head,
  });
  resumeShipFlows();
  await waitFor(() => Promise.resolve(check.runs() >= 1), 10_000, "check run");
  fs.rmSync(leftover);
  const flow = await finished(stack.card);
  assert.equal(check.runs(), 1);
  assert.equal(flow.branches[0]?.checkSkipped, false);
});

void test("a passed commit that no longer resolves runs the check", async () => {
  const check = countingCheck();
  const stack = await newStack({
    checkCommand: check.command,
    scenario: { checks: "fail" },
  });
  await startShip(stack, ["unit-1"]);
  await finished(stack.card);
  const runs = check.runs();
  setGhScenario(stack.ghScenario, { checks: "pass" });
  const stored = store.getCard(stack.card.id)!.shipFlow!;
  await store.setShipFlow(stack.card.id, {
    ...stored,
    state: "stopped",
    branches: stored.branches.map((b) => ({ ...b, passed: "0".repeat(40) })),
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), runs + 1);
  assert.equal(flow.branches[0]?.checkSkipped, false);
});

void test("a retry after a failed check runs the check again", async () => {
  const check = countingCheck(true);
  const stack = await newStack({ checkCommand: check.command });
  await startShip(stack, ["unit-1"]);
  const first = await finished(stack.card);
  assert.equal(first.failedStep, "checking");
  assert.equal(check.runs(), 1);
  assert.equal(first.branches[0]?.passed, null);
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), 2);
  assert.equal(flow.branches[0]?.checkSkipped, false);
});

void test("a flow on another branch name or another repository does not inherit the passed commit", async () => {
  for (const other of [
    { name: "unit-0", repository: undefined },
    { name: "unit-1", repository: "/tmp/elsewhere" },
  ]) {
    const check = countingCheck();
    const stack = await newStack({ checkCommand: check.command });
    const tip = (await gitOutput(stack.worktree, "rev-parse", "unit-1")).trim();
    await storeRunning(stack, { name: other.name, passed: tip });
    const stored = store.getCard(stack.card.id)!.shipFlow!;
    await store.setShipFlow(stack.card.id, {
      ...stored,
      state: "stopped",
      repository: other.repository ?? stored.repository,
    });
    await startShip(stack, ["unit-1"]);
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", flow.reason ?? "");
    assert.equal(check.runs(), 1, JSON.stringify(other));
    assert.equal(flow.branches[0]?.checkSkipped, false);
    assert.equal(
      groupStatesOf(stack.card.id).includes("ship_check_skipped"),
      false,
    );
  }
});

void test("an empty check command records no passed commit and no skip", async () => {
  const stack = await newStack({
    checkCommand: "",
    scenario: { checks: "fail" },
  });
  await startShip(stack, ["unit-1"]);
  const first = await finished(stack.card);
  assert.equal(first.failedStep, "waiting_checks");
  assert.equal(first.branches[0]?.passed, null);
  setGhScenario(stack.ghScenario, { checks: "pass" });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.branches[0]?.passed, null);
  assert.equal(flow.branches[0]?.checkSkipped, false);
  assert.equal(
    groupStatesOf(stack.card.id).includes("ship_check_skipped"),
    false,
  );
  assert.equal(
    calls.some((c) => c.cmd === "env"),
    false,
  );
});

void test("a conflict with main and a refused session send stops at merging_main and aborts the merge", async () => {
  const stack = await newStack();
  await store.markSessionLost(stack.card.id, undefined);
  assert.equal(
    store.getCard(stack.card.id)?.sessions?.some((s) => s.tmuxSession != null),
    false,
  );
  await pushToMain(stack.bare, { "a.txt": "main side\n" }, "main edit");
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "merging_main");
  assert.equal(
    flow.reason,
    "merge conflict in a.txt; session send refused: no-live-session",
  );
  assert.deepEqual(
    flow.branches.map((b) => b.state),
    ["failed", "queued"],
  );
  assert.equal(await gitOutput(stack.worktree, "status", "--porcelain"), "");
  assert.ok(calls.some((c) => c.args.join(" ") === "merge --abort"));
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    false,
  );
  assert.deepEqual(ghCalls(stack), []);
});

/** Give `unit-1` a Markdown base from main and a branch paragraph, then push a conflicting main paragraph. */
async function notesConflict(stack: Stack): Promise<void> {
  await pushToMain(stack.bare, { "NOTES.md": "# Notes\n" }, "notes base");
  await gitOutput(stack.worktree, "fetch", "-q", "origin");
  await gitOutput(stack.worktree, "checkout", "-q", "unit-1");
  await gitOutput(stack.worktree, "merge", "-q", "--no-edit", "origin/main");
  fs.writeFileSync(
    path.join(stack.worktree, "NOTES.md"),
    "# Notes\n\nbranch para\n",
  );
  await gitOutput(stack.worktree, "add", "-A");
  await gitOutput(stack.worktree, "commit", "-qm", "branch notes");
  await gitOutput(stack.worktree, "checkout", "-q", "group-work");
  await pushToMain(
    stack.bare,
    { "NOTES.md": "# Notes\n\nmain para\n" },
    "main notes",
  );
}

interface SentMessage {
  caller: unknown;
  text: string;
}

/**
 * Replace `shipTools.sendInput` with a recorder that answers confirmed.
 *
 * @remarks `session` runs once after the send, as the card's session would, outside the flow.
 */
function recordSends(session: () => Promise<void>): SentMessage[] {
  const sent: SentMessage[] = [];
  shipTools.sendInput = (caller, _card, text) => {
    sent.push({ caller, text });
    setTimeout(() => void session(), 0);
    return Promise.resolve("confirmed");
  };
  return sent;
}

async function sessionMerges(
  stack: Stack,
  resolved: Record<string, string>,
): Promise<void> {
  await gitOutput(stack.worktree, "merge", "origin/main").catch(
    () => undefined,
  );
  for (const [file, text] of Object.entries(resolved)) {
    fs.writeFileSync(path.join(stack.worktree, file), text);
  }
  await gitOutput(stack.worktree, "add", "-A");
  await gitOutput(stack.worktree, "commit", "--no-edit");
}

async function moveToAgentDone(stack: Stack): Promise<void> {
  markerCount += 1;
  await store.applyMarker(
    stack.card.id,
    undefined,
    "agent_done",
    undefined,
    `marker-${markerCount}`,
    "status_agent_done",
  );
}

void test("a conflict only in a Markdown file is merged by the flow with main first and the branch after", async () => {
  const stack = await newStack();
  await notesConflict(stack);
  const sent = recordSends(() => Promise.resolve());
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done");
  assert.deepEqual(sent, []);
  const notes = await gitOutput(stack.worktree, "show", "unit-1:NOTES.md");
  assert.equal(notes.includes("<<<<<<<"), false);
  assert.ok(notes.indexOf("main para") >= 0);
  assert.ok(notes.indexOf("main para") < notes.indexOf("branch para"));
  const commit = await gitOutput(
    stack.worktree,
    "rev-list",
    "--parents",
    "-1",
    "unit-1",
  );
  assert.equal(commit.split(" ").length, 3);
});

void test("a conflict in a code file and a Markdown file goes to the card session and the flow waits for its merge", async () => {
  const stack = await newStack();
  await notesConflict(stack);
  await pushToMain(stack.bare, { "a.txt": "main side\n" }, "main edit");
  const sent = recordSends(async () => {
    await sessionMerges(stack, {
      "a.txt": "resolved\n",
      "NOTES.md": "# Notes\n\nmain para\n\nbranch para\n",
    });
    await moveToAgentDone(stack);
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.caller, CALLER);
  assert.equal(
    sent[0]?.text,
    `Ship flow: the merge of origin/main into unit-1 conflicts in NOTES.md, a.txt. In ${stack.worktree}, merge origin/main into unit-1, resolve every conflict, run the scoped checks, commit the merge, do not push, then report DONE.`,
  );
  assert.equal(
    await gitOutput(stack.worktree, "show", "unit-1:a.txt"),
    "resolved",
  );
});

void test("the flow stops after the wait cap when the session never merges", async () => {
  const stack = await newStack();
  shipTools.sessionMergeWaitMs = 200;
  recordSends(() => Promise.resolve());
  await pushToMain(stack.bare, { "a.txt": "main side\n" }, "main edit");
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "merging_main");
  assert.equal(
    flow.reason,
    "the session did not merge origin/main within 60 minutes",
  );
  const items = decisionsOf(stack.card.id);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, "ship_failure");
});

void test("the third conflict stops the flow after 2 session sends", async () => {
  const stack = await newStack();
  await pushToMain(stack.bare, { "a.txt": "main 0\n" }, "main edit 0");
  let sends = 0;
  shipTools.sendInput = async () => {
    sends += 1;
    await sessionMerges(stack, { "a.txt": `resolved ${sends}\n` });
    await moveToAgentDone(stack);
    await pushToMain(stack.bare, { "a.txt": `main ${sends}\n` }, "main again");
    return "confirmed";
  };
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(sends, 2);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "merging_main");
  assert.equal(
    flow.reason,
    "merge conflict in a.txt; the session did not settle it after 2 sends",
  );
});

void test("the flow keeps waiting while the session leaves an untracked file in the worktree", async () => {
  const stack = await newStack();
  const leftover = path.join(stack.worktree, "scratch.txt");
  recordSends(async () => {
    await sessionMerges(stack, { "a.txt": "resolved\n" });
    fs.writeFileSync(leftover, "left behind\n");
    await moveToAgentDone(stack);
  });
  await pushToMain(stack.bare, { "a.txt": "main side\n" }, "main edit");
  await startShip(stack, ["unit-1"]);
  await waitFor(
    () => Promise.resolve(fs.existsSync(leftover)),
    10_000,
    "session work",
  );
  const lockFreeStatuses = () =>
    calls.filter((c) => c.args.includes("--no-optional-locks")).length;
  const seen = lockFreeStatuses();
  await waitFor(
    () => Promise.resolve(lockFreeStatuses() >= seen + 2),
    10_000,
    "two more status polls",
  );
  const waiting = store.getCard(stack.card.id)!.shipFlow!;
  assert.equal(waiting.state, "running");
  assert.equal(waiting.branches[0]?.state, "merging_main");
  fs.rmSync(leftover);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done");
});

void test("a resumed flow at merging_main with a dirty worktree waits for the session and then finishes", async () => {
  const stack = await newStack();
  const tip1 = await gitOutput(stack.worktree, "rev-parse", "unit-1");
  const leftover = path.join(stack.worktree, "scratch.txt");
  fs.writeFileSync(leftover, "left behind\n");
  await storeRunning(stack, { state: "merging_main", tip: tip1 });
  resumeShipFlows();
  const lockFreeStatuses = () =>
    calls.filter((c) => c.args.includes("--no-optional-locks")).length;
  await waitFor(
    () => Promise.resolve(lockFreeStatuses() >= 2),
    10_000,
    "two status polls",
  );
  const waiting = store.getCard(stack.card.id)!.shipFlow!;
  assert.equal(waiting.state, "running");
  assert.equal(waiting.branches[0]?.state, "merging_main");
  await moveToAgentDone(stack);
  fs.rmSync(leftover);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
});

void test("the subset check stops at checking when a branch carries a file only an earlier branch changed", async () => {
  const stack = await newStack();
  afterCall.hook = async (call) => {
    if (call.cmd === "gh" && call.args[1] === "merge") {
      await pushToMain(stack.bare, { "a.txt": null }, "drop a");
    }
  };
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "checking");
  assert.equal(flow.reason, "files outside this branch: a.txt");
  assert.deepEqual(
    flow.branches.map((b) => b.state),
    ["merged", "failed"],
  );
  assert.equal(ghCalls(stack).filter((a) => a[1] === "create").length, 1);
  await assertSafeCalls(stack);
});

void test("in the Dispatch repository an em dash in an added doc line stops at checking under any diff config", async () => {
  const stack = await newStack();
  const inTree = (...args: string[]) => gitOutput(stack.worktree, ...args);
  await inTree("config", "diff.noprefix", "true");
  await inTree("config", "color.ui", "always");
  await inTree("config", "diff.mnemonicPrefix", "true");
  await inTree("checkout", "-q", "unit-1");
  fs.writeFileSync(
    path.join(stack.worktree, "package.json"),
    JSON.stringify({ name: "@theyashgupta/dispatch" }),
  );
  fs.mkdirSync(path.join(stack.worktree, "docs"), { recursive: true });
  fs.writeFileSync(
    path.join(stack.worktree, "docs", "x.md"),
    `a ${String.fromCharCode(0x2014)} b\n`,
  );
  await inTree("add", "-A");
  await inTree("commit", "-qm", "prose");
  await inTree("checkout", "-q", "group-work");
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.failedStep, "checking");
  assert.equal(
    flow.reason,
    "prose rule: 1 violations, first em-dash in docs/x.md",
  );
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    false,
  );
});

/**
 * A stack whose `unit-1` makes the worktree a Dispatch repository with a pass-through slot gate
 * and a `lint:typed` script that counts its runs and exits with `exitCode`.
 */
async function typedLintStack(
  exitCode: number,
): Promise<{ stack: Stack; lintRuns: () => number }> {
  const stack = await newStack();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-lint-"));
  roots.push(dir);
  const count = path.join(dir, "count.txt");
  const lint = path.join(dir, "lint.mjs");
  fs.writeFileSync(
    lint,
    [
      `import fs from "node:fs";`,
      `fs.appendFileSync(${JSON.stringify(count)}, "x\\n");`,
      `console.log("board-switcher.test.ts:4:9 no-unnecessary-type-assertion");`,
      `process.exit(${exitCode});`,
    ].join("\n"),
  );
  const inTree = (...args: string[]) => gitOutput(stack.worktree, ...args);
  await inTree("checkout", "-q", "unit-1");
  fs.writeFileSync(
    path.join(stack.worktree, "package.json"),
    JSON.stringify({
      name: "@theyashgupta/dispatch",
      version: "1.0.0",
      scripts: { "lint:typed": `node ${lint}` },
    }),
  );
  fs.mkdirSync(path.join(stack.worktree, "scripts"), { recursive: true });
  fs.writeFileSync(
    path.join(stack.worktree, "scripts", "with-check-slot.mjs"),
    [
      `import { spawnSync } from "node:child_process";`,
      `const [cmd, ...args] = process.argv.slice(2);`,
      `process.exit(spawnSync(cmd, args, { stdio: "inherit" }).status ?? 1);`,
    ].join("\n"),
  );
  await inTree("add", "-A");
  await inTree("commit", "-qm", "dispatch");
  await inTree("checkout", "-q", "group-work");
  return {
    stack,
    lintRuns: () =>
      fs.existsSync(count)
        ? fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length
        : 0,
  };
}

void test("in the Dispatch repository a typed lint error stops at checking with the lint output in the reason", async () => {
  const { stack, lintRuns } = await typedLintStack(1);
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "checking");
  const reason = flow.reason ?? "";
  assert.match(
    reason,
    /^check command failed at step lint:typed with exit code 1:/,
  );
  assert.match(
    reason,
    /board-switcher\.test\.ts:4:9 no-unnecessary-type-assertion/,
  );
  assert.equal(lintRuns(), 1);
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    false,
  );
  assert.deepEqual(ghCalls(stack), []);
});

void test("in the Dispatch repository a passing typed lint continues to the push", async () => {
  const { stack, lintRuns } = await typedLintStack(0);
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(lintRuns(), 1);
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    true,
  );
});

void test("resumeShipFlows finishes a stored running flow from its stored tips without a second PR", async () => {
  const stack = await newStack();
  const inTree = (...args: string[]) => gitOutput(stack.worktree, ...args);
  const tip1 = await inTree("rev-parse", "unit-1");
  const tip2 = await inTree("rev-parse", "unit-2");
  const tip3 = await inTree("rev-parse", SPECS);
  await pushToMain(stack.bare, { "a.txt": "unit-1\n" }, "feat: unit-1 (#1)");
  await inTree("checkout", "-q", "unit-2");
  await inTree("fetch", "-q", "origin");
  await inTree("merge", "-q", "--no-edit", "origin/main");
  await inTree("push", "-q", "-u", "origin", "unit-2");
  const checked2 = await inTree("rev-parse", "HEAD");
  fs.writeFileSync(
    path.join(path.dirname(stack.ghLog), "gh-state.json"),
    JSON.stringify({
      next: 3,
      prs: {
        "2": {
          head: "unit-2",
          title: "feat: unit-2",
          state: "OPEN",
          polls: 0,
          mergePolls: 0,
        },
      },
    }),
  );
  const shipBranch = (
    name: string,
    fields: Partial<ShipFlow["branches"][number]>,
  ) => ({
    ...branchInput(name),
    state: "queued" as const,
    pr: null,
    checks: null,
    identity: null,
    admin: false,
    tip: null,
    checked: null,
    passed: null,
    checkSkipped: false,
    ...fields,
  });
  await store.setShipFlow(stack.card.id, {
    state: "running",
    rights: "merge",
    repository: stack.repo,
    repo: "acme/app",
    orchestratorId: "orc-sbx",
    identity: ME,
    branches: [
      shipBranch("unit-1", {
        state: "merged",
        pr: 1,
        checks: "passed",
        identity: "passed",
        tip: tip1,
      }),
      shipBranch("unit-2", {
        state: "waiting_checks",
        pr: 2,
        checks: "pending",
        tip: tip2,
        checked: checked2,
      }),
      shipBranch(SPECS, {}),
    ],
    failedStep: null,
    reason: null,
    decisionId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  });
  resumeShipFlows();
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.state, b.pr, b.tip]),
    [
      ["unit-1", "merged", 1, tip1],
      ["unit-2", "merged", 2, tip2],
      [SPECS, "merged", 3, tip3],
    ],
  );
  const gh = ghCalls(stack);
  assert.deepEqual(
    gh.filter((a) => a[1] === "create").map((a) => a[a.indexOf("--head") + 1]),
    [SPECS],
  );
  assert.deepEqual(
    gh.filter((a) => a[1] === "merge").map((a) => a[2]),
    ["2", "3"],
  );
  const diffs = calls
    .filter((c) => c.cmd === "git" && c.args.includes("diff"))
    .map((c) => c.args.join(" "));
  assert.ok(
    diffs.includes(
      [...DIFF_ARGS, `${"-".repeat(2)}name-only`, tip2, tip3].join(" "),
    ),
  );
  assert.equal(
    calls.some((c) => c.args[0] === "merge-base"),
    false,
  );
  assert.deepEqual(
    calls.filter((c) => c.args[0] === "push").map((c) => c.args[3]),
    [`${flow.branches[2]?.checked}:refs/heads/${SPECS}`],
  );
  assert.ok(gh.length > 0);
  for (const argv of gh) {
    assert.deepEqual(argv.slice(-2), ["-".repeat(2) + "repo", "acme/app"]);
  }
  await assertSafeCalls(stack);
});

async function refusedBranches(
  stack: Stack,
  names: string[],
  code = "invalid-branch-name",
): Promise<void> {
  await assert.rejects(startShip(stack, names), (err: HttpError) => {
    assert.equal(err.status, 400, names.join(","));
    assert.equal(err.code, code, names.join(","));
    return true;
  });
  assert.equal(store.getCard(stack.card.id)?.shipFlow, undefined);
}

void test("startShip refuses a branch that is not a unit or specs branch, a reserved or base name and a remote-only branch", async () => {
  const stack = await newStack();
  const units = (...branches: string[]) =>
    store.setLoopProgress(stack.card.id, {
      ...progress(branches.map(() => "built, awaiting /ship")),
      units: progress(branches.map(() => "built, awaiting /ship")).units.map(
        (u, i) => ({ ...u, branch: branches[i] ?? null }),
      ),
    });
  await refusedBranches(stack, ["group-work"]);
  await refusedBranches(stack, ["unit-1", "test/other-specs"]);
  for (const name of ["main", "master", "HEAD", "refs/heads/main"]) {
    await units("unit-1", name);
    await refusedBranches(stack, [name]);
  }
  await store.setCardWorkspace(stack.card.id, {
    folder: path.dirname(stack.worktree),
    repos: [{ path: stack.repo, base: "unit-2" }],
  });
  await units("unit-1", "unit-2");
  await refusedBranches(stack, ["unit-1", "unit-2"]);
  await store.setCardWorkspace(stack.card.id, {
    folder: path.dirname(stack.worktree),
    repos: [{ path: stack.repo, base: "main" }],
  });
  await gitOutput(
    stack.worktree,
    "push",
    "-q",
    "origin",
    "unit-1:refs/heads/remote-only",
  );
  await units("unit-1", "remote-only");
  calls.length = 0;
  await refusedBranches(stack, ["unit-1", "remote-only"]);
  assert.deepEqual(
    calls.map((c) => c.args.join(" ")),
    [
      `rev-parse ${"-".repeat(2)}verify ${"-".repeat(2)}quiet refs/heads/unit-1`,
      `rev-parse ${"-".repeat(2)}verify ${"-".repeat(2)}quiet refs/heads/remote-only`,
    ],
  );
  assert.equal(
    (await gitOutput(stack.worktree, "branch", "--list", "remote-only")).trim(),
    "",
  );
});

void test("startShip refuses a repository with no board entry", async () => {
  const stack = await newStack();
  await store.updateBoard(SBX, { repositories: [] });
  await refusedBranches(stack, ["unit-1"], "unknown-repository");
  assert.deepEqual(calls, []);
});

void test("a LOCAL group finds the default check command of a workspace folder repository", async () => {
  const { root, repo, ws } = await shipStack();
  roots.push(root);
  const { g } = await startedGroup(store, {
    workspacePath: ws,
    repos: [{ path: repo, base: "main" }],
  });
  await store.setLoopProgress(
    g.id,
    progress(["built, awaiting /ship", "shipped"]),
  );
  const gh = writeFakeGh(env.binDir, root);
  setGhScenario(gh.scenario, { checks: "pass" });
  calls.length = 0;
  const before = store.getBoard(DEFAULT_BOARD_KEY)!.policy;
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...before,
    shipRights: "merge",
  });
  await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, repo);
  try {
    await startShipFlow(
      { boardKey: DEFAULT_BOARD_KEY, orchestratorId: "orc-local" },
      store.getCard(g.id)!,
      { repository: repo, branches: [branchInput("unit-1")] },
    );
    await finished(g);
    const checkRun = calls.find((c) => c.cmd === "env");
    assert.deepEqual(checkRun?.args, [
      "-u",
      "NODE_ENV",
      "DISPATCH_CHECK_WAIT_SECONDS=5400",
      "DISPATCH_CHECK_CLASS=ship",
      ...DEFAULT_CHECK_COMMAND.split(" "),
    ]);
  } finally {
    await store.removeWorkspaceFolder(DEFAULT_BOARD_KEY, repo);
    await store.setBoardPolicy(DEFAULT_BOARD_KEY, before);
  }
});

void test("an empty check rollup waits 3 polls, then counts as passed", async () => {
  const stack = await newStack({ scenario: { checks: "none" } });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  const gh = ghCalls(stack);
  const views = gh.findIndex((a) => a[1] === "merge");
  assert.equal(gh.slice(0, views).filter((a) => a[1] === "view").length, 4);
  await assertSafeCalls(stack);
});

void test("a new start_ship reuses the open PR of a branch in place of a second create", async () => {
  const stack = await newStack();
  await gitOutput(stack.worktree, "push", "-q", "origin", "unit-1");
  fs.writeFileSync(
    path.join(path.dirname(stack.ghLog), "gh-state.json"),
    JSON.stringify({
      next: 8,
      prs: {
        "7": {
          head: "unit-1",
          title: "feat: unit-1",
          state: "OPEN",
          polls: 0,
          mergePolls: 0,
        },
      },
    }),
  );
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.pr]),
    [
      ["unit-1", 7],
      ["unit-2", 8],
    ],
  );
  const gh = ghCalls(stack);
  assert.deepEqual(
    gh.filter((a) => a[1] === "list"),
    ["unit-1", "unit-2"].map((name) => [
      "pr",
      "list",
      "-".repeat(2) + "head",
      name,
      "-".repeat(2) + "base",
      "main",
      "-".repeat(2) + "state",
      "open",
      "-".repeat(2) + "json",
      "number,baseRefName,isCrossRepository",
    ]),
  );
  assert.deepEqual(
    gh.filter((a) => a[1] === "create").map((a) => a[a.indexOf("--head") + 1]),
    ["unit-2"],
  );
  await assertSafeCalls(stack);
});

const createdHeads = (stack: Stack): string[] =>
  ghCalls(stack)
    .filter((a) => a[1] === "create")
    .map((a) => a[a.indexOf("--head") + 1] ?? "");

void test("an open PR seeded before the start is looked up before the push and adopted even when the list hides it after the push", async () => {
  const stack = await newStack({ scenario: { hideOpenPrs: "afterPush" } });
  const older = (await gitOutput(stack.worktree, "rev-parse", "main")).trim();
  await gitOutput(
    stack.worktree,
    "push",
    "-q",
    "origin",
    `${older}:refs/heads/unit-1`,
  );
  seedPr(stack, "unit-1", { headRefOid: older });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.pr]),
    [["unit-1", 7]],
  );
  assert.deepEqual(createdHeads(stack), []);
  await assertSafeCalls(stack);
});

void test("a branch with only a closed PR opens a new PR", async () => {
  const stack = await newStack();
  await gitOutput(stack.worktree, "push", "-q", "origin", "unit-1");
  seedPr(stack, "unit-1", { state: "CLOSED" });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.pr]),
    [["unit-1", 8]],
  );
  assert.deepEqual(createdHeads(stack), ["unit-1"]);
  await assertSafeCalls(stack);
});

void test("a create that reports an existing PR adopts the PR its message names", async () => {
  const stack = await newStack({ scenario: { hideOpenPrs: "always" } });
  await gitOutput(stack.worktree, "push", "-q", "origin", "unit-1");
  seedPr(stack, "unit-1", {});
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.reason?.includes("already exists") ?? false, false);
  assert.deepEqual(
    flow.branches.map((b) => [b.name, b.pr]),
    [["unit-1", 7]],
  );
  assert.deepEqual(createdHeads(stack), ["unit-1"]);
  await assertSafeCalls(stack);
});

void test("ship rights set to none during a flow stop it at the current step", async () => {
  try {
    const stack = await newStack({
      scenario: { checks: "pending", pendingPolls: 50 },
    });
    afterCall.hook = async (call) => {
      if (call.cmd === "gh" && call.args[1] === "view") {
        await setPolicy({ shipRights: "none" });
      }
    };
    await startShip(stack, ["unit-1", "unit-2"]);
    const flow = await finished(stack.card);
    assert.equal(flow.state, "stopped");
    assert.equal(flow.failedStep, "waiting_checks");
    assert.equal(flow.reason, "ship rights were removed");
    assert.deepEqual(
      flow.branches.map((b) => b.state),
      ["failed", "queued"],
    );
    assert.equal(ghCalls(stack).filter((a) => a[1] === "view").length, 1);
  } finally {
    await setPolicy({ shipRights: "merge" });
  }
});

void test("ship rights lowered to open_prs during a flow wait for the user merge and never merge", async () => {
  try {
    const stack = await newStack({
      scenario: { checks: "pending", pendingPolls: 1, userMergesAfterPolls: 1 },
    });
    afterCall.hook = async (call) => {
      if (call.cmd === "gh" && call.args[1] === "view") {
        await setPolicy({ shipRights: "open_prs" });
      }
    };
    const started = await startShip(stack, ["unit-1"]);
    assert.equal(started.rights, "merge");
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", flow.reason ?? "");
    assert.equal(flow.rights, "open_prs");
    assert.equal(
      ghCalls(stack).some((a) => a[1] === "merge"),
      false,
    );
    assert.equal(store.getCard(stack.card.id)?.column, "in_progress");
  } finally {
    await setPolicy({ shipRights: "merge" });
  }
});

void test("a failed PR poll is retried, and 5 failures in a row stop the flow", async () => {
  const flaky = await newStack({ scenario: { checks: "pass", failViews: 4 } });
  await startShip(flaky, ["unit-1"]);
  const ok = await finished(flaky.card);
  assert.equal(ok.state, "done", ok.reason ?? "");

  const down = await newStack({ scenario: { checks: "pass", failViews: 5 } });
  await startShip(down, ["unit-1"]);
  const flow = await finished(down.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "waiting_checks");
  assert.equal(
    flow.reason,
    "PR poll failed 5 times: fake gh: error connecting to api.github.com",
  );
});

void test("a worktree with uncommitted changes stops at merging_main before any checkout", async () => {
  const stack = await newStack();
  fs.writeFileSync(path.join(stack.worktree, "README.md"), "edited\n");
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "merging_main");
  assert.equal(flow.reason, "worktree has uncommitted changes");
  assert.equal(
    calls.some((c) => c.args[0] === "checkout" || c.args[0] === "fetch"),
    false,
  );
  assert.equal(
    await gitOutput(stack.worktree, "rev-parse", "--abbrev-ref", "HEAD"),
    "group-work",
  );
});

void test("a runner that throws in its stop handler is stored as stopped with the error line", async () => {
  const stack = await newStack();
  afterCall.hook = (call) =>
    call.args[0] === "fetch"
      ? Promise.reject(new Error("fetch broke"))
      : Promise.resolve();
  const insert = store.insertDecisionItem.bind(store);
  store.insertDecisionItem = () => {
    throw new Error("decision store is down\nsecond line");
  };
  try {
    await startShip(stack, ["unit-1"]);
    await waitFor(
      () =>
        Promise.resolve(
          store.getCard(stack.card.id)?.shipFlow?.state !== "running",
        ),
      5000,
      "flow leaves running",
    );
  } finally {
    store.insertDecisionItem = insert;
  }
  const flow = store.getCard(stack.card.id)!.shipFlow!;
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "merging_main");
  assert.equal(flow.reason, "decision store is down");
  assert.notEqual(flow.finishedAt, null);
  assert.equal(decisionsOf(stack.card.id).length, 0);
  assert.deepEqual(groupStatesOf(stack.card.id), ["ship_stopped"]);
});

/** Store one open PR 7 for `head` in the fake gh state, with the given extra fields. */
function seedPr(stack: Stack, head: string, extra: Record<string, unknown>) {
  fs.writeFileSync(
    path.join(path.dirname(stack.ghLog), "gh-state.json"),
    JSON.stringify({
      next: 8,
      prs: {
        "7": {
          head,
          title: `feat: ${head}`,
          state: "OPEN",
          polls: 0,
          mergePolls: 0,
          ...extra,
        },
      },
    }),
  );
}

void test("an open PR into another base or from a fork is not reused", async () => {
  for (const extra of [{ base: "base/other" }, { cross: true }]) {
    const stack = await newStack();
    seedPr(stack, "unit-1", extra);
    await startShip(stack, ["unit-1"]);
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", `${JSON.stringify(extra)} ${flow.reason}`);
    assert.equal(flow.branches[0]?.pr, 8, JSON.stringify(extra));
    const gh = ghCalls(stack);
    assert.equal(gh.filter((a) => a[1] === "create").length, 1);
    assert.deepEqual(
      gh.filter((a) => a[1] === "merge").map((a) => a[2]),
      ["8"],
    );
  }
});

/** The `gh pr view <n> --json headRefOid` calls of a stack. */
function headViews(stack: Stack): string[][] {
  return ghCalls(stack).filter(
    (a) => a[1] === "view" && a[a.indexOf("--json") + 1] === "headRefOid",
  );
}

void test("an open PR listed with a stale head is adopted once its head reads the pushed commit", async () => {
  const stack = await newStack();
  seedPr(stack, "unit-1", { headRefOid: "0".repeat(40), staleViews: 2 });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.branches[0]?.pr, 7);
  const gh = ghCalls(stack);
  assert.equal(gh.filter((a) => a[1] === "create").length, 0);
  assert.equal(headViews(stack).length, 3);
  assert.ok(
    gh.some(
      (a) =>
        a[1] === "view" &&
        a[2] === "7" &&
        a.includes("state,statusCheckRollup"),
    ),
  );
  assert.deepEqual(
    gh.filter((a) => a[1] === "merge").map((a) => a[2]),
    ["7"],
  );
});

void test("an adopted PR whose head stays stale for 5 reads stops the flow at pushing", async () => {
  const stack = await newStack();
  const stale = "0".repeat(40);
  seedPr(stack, "unit-1", { headRefOid: stale, staleViews: 5 });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "pushing");
  const pushed = await gitOutput(stack.bare, "rev-parse", "unit-1");
  assert.equal(
    flow.reason,
    `PR 7 head is ${stale} after 5 reads, expected ${pushed}`,
  );
  assert.equal(headViews(stack).length, 5);
  assert.equal(ghCalls(stack).filter((a) => a[1] === "create").length, 0);
});

void test("a resumed flow whose HEAD is not the checked commit stops before it pushes", async () => {
  const stack = await newStack();
  const tip1 = await gitOutput(stack.worktree, "rev-parse", "unit-1");
  const tip2 = await gitOutput(stack.worktree, "rev-parse", "unit-2");
  await gitOutput(stack.worktree, "checkout", "-q", "unit-2");
  await store.setShipFlow(stack.card.id, {
    state: "running",
    rights: "merge",
    repository: stack.repo,
    repo: null,
    orchestratorId: "orc-sbx",
    identity: ME,
    branches: [
      {
        ...branchInput("unit-1"),
        state: "pushing",
        pr: null,
        checks: null,
        identity: null,
        admin: false,
        tip: tip1,
        checked: tip1,
        passed: null,
        checkSkipped: false,
      },
    ],
    failedStep: null,
    reason: null,
    decisionId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  });
  resumeShipFlows();
  const flow = await finished(stack.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, "pushing");
  assert.equal(flow.reason, "branch moved since the check");
  assert.notEqual(tip1, tip2);
  assert.equal(
    calls.some((c) => c.args[0] === "push"),
    false,
  );
  assert.deepEqual(ghCalls(stack), []);
  assert.equal(decisionsOf(stack.card.id).length, 1);
});

void test("a runner whose card is gone stops with no write, no decision item and no merge", async () => {
  const stack = await newStack({
    scenario: { checks: "pending", pendingPolls: 1000 },
  });
  const id = stack.card.id;
  let unwound = false;
  afterCall.hook = async (call) => {
    if (!unwound && call.cmd === "gh" && call.args[1] === "view") {
      unwound = true;
      assert.equal((await store.unwindGroup(id, "todo")).ok, true);
    }
  };
  await startShip(stack, ["unit-1", "unit-2"]);
  await waitFor(() => Promise.resolve(unwound), 30_000, "card unwound");
  await new Promise((r) => setTimeout(r, 400));
  const views = ghCalls(stack).filter((a) => a[1] === "view").length;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(ghCalls(stack).filter((a) => a[1] === "view").length, views);
  assert.equal(views, 1);
  assert.equal(store.getCard(id), undefined);
  assert.equal(
    ghCalls(stack).some((a) => a[1] === "merge"),
    false,
  );
  assert.equal(decisionsOf(id).length, 0);
  for (const board of store.listBoards()) {
    assert.deepEqual(
      store.listDecisionItems(board.key).filter((d) => d.cardId === id),
      [],
    );
  }
});

void test("a resumed flow on a card with no workspace path stops with a decision item and runs no git", async () => {
  const a = await store.createLocalCard(SBX, "nows a", "");
  const b = await store.createLocalCard(SBX, "nows b", "");
  const made = await store.createGroupCard(SBX, "no workspace", [a.id, b.id]);
  assert.ok(made.ok);
  const id = made.card.id;
  assert.equal(store.getCard(id)?.workspacePath, undefined);
  calls.length = 0;
  await store.setShipFlow(id, {
    state: "running",
    rights: "merge",
    repository: "/tmp/no-repo",
    repo: null,
    orchestratorId: "orc-sbx",
    identity: ME,
    branches: [
      {
        ...branchInput("unit-1"),
        state: "waiting_checks",
        pr: 3,
        checks: "pending",
        identity: null,
        admin: false,
        tip: "a".repeat(40),
        checked: "a".repeat(40),
        passed: null,
        checkSkipped: false,
      },
    ],
    failedStep: null,
    reason: null,
    decisionId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  });
  resumeShipFlows();
  const flow = await finished(made.card);
  assert.equal(flow.state, "stopped");
  assert.equal(flow.reason, "group has no workspace");
  assert.equal(flow.failedStep, "waiting_checks");
  assert.deepEqual(calls, []);
  const [item] = decisionsOf(id);
  assert.equal(item?.id, flow.decisionId);
});

void test("a refused move to Done keeps the flow done and raises one manual move item", async () => {
  const stack = await newStack();
  const move = store.moveCardManual.bind(store);
  store.moveCardManual = () => Promise.reject(new Error("board store is down"));
  try {
    await startShip(stack, ["unit-1"]);
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", flow.reason ?? "");
    await waitFor(
      () =>
        Promise.resolve(
          store.getCard(stack.card.id)?.shipFlow?.decisionId != null,
        ),
      5000,
      "manual move item",
    );
  } finally {
    store.moveCardManual = move;
  }
  const flow = store.getCard(stack.card.id)!.shipFlow!;
  assert.equal(flow.state, "done");
  assert.equal(store.getCard(stack.card.id)?.column, "in_progress");
  const items = decisionsOf(stack.card.id);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, flow.decisionId);
  assert.equal(items[0]?.kind, "ship_failure");
  assert.equal(
    items[0]?.question,
    "Every branch merged, but the move to Done failed: board store is down. Move the group to Done by hand.",
  );
});

void test("startShip refuses a missing worktree before any git call and an empty identity value", async () => {
  const stack = await newStack();
  const input = { repository: stack.repo, branches: [branchInput("unit-1")] };
  const refused = (code: string) =>
    assert.rejects(
      startShipFlow(CALLER, store.getCard(stack.card.id)!, input),
      (err: HttpError) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, code);
        return true;
      },
    );
  await gitOutput(stack.repo, "config", "user.email", "");
  await refused("no-git-identity");
  await gitOutput(stack.repo, "config", "user.email", ME.email);
  await gitOutput(stack.repo, "config", "user.name", "");
  await refused("no-git-identity");
  await gitOutput(stack.repo, "config", "user.name", ME.name);
  assert.equal(store.getCard(stack.card.id)?.shipFlow, undefined);
  fs.rmSync(stack.worktree, { recursive: true, force: true });
  calls.length = 0;
  await refused("no-workspace");
  assert.deepEqual(calls, []);
  assert.equal(store.getCard(stack.card.id)?.shipFlow, undefined);
});

const ADMIN = "-".repeat(2) + "admin";

/** Assert the flow stopped at `step` with `reason` and one `ship_failure` item, and return the merge calls. */
function assertStoppedAt(
  stack: Stack,
  flow: ShipFlow,
  step: ShipBranchState,
  reason: string | RegExp,
): string[][] {
  assert.equal(flow.state, "stopped");
  assert.equal(flow.failedStep, step);
  if (typeof reason === "string") assert.equal(flow.reason, reason);
  else assert.match(flow.reason ?? "", reason);
  assert.equal(decisionsOf(stack.card.id).length, 1);
  return ghCalls(stack).filter((a) => a[1] === "merge");
}

void test("a merge block that is not the signature rule gets no admin retry and stops at merging", async () => {
  const blocked =
    "GraphQL: Pull request is not mergeable: the base branch policy prohibits the merge. (mergePullRequest)";
  const stack = await newStack({
    scenario: { checks: "pass", mergeError: blocked },
  });
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  const merges = assertStoppedAt(stack, flow, "merging", blocked);
  assert.equal(merges.length, 1);
  assert.equal(merges[0]?.includes(ADMIN), false);
  assert.equal(flow.branches[0]?.admin, false);
  assert.deepEqual(
    flow.branches.map((b) => b.state),
    ["failed", "queued"],
  );
});

void test("an admin retry that itself fails stops at merging and records no admin merge", async () => {
  const denied =
    "GraphQL: Administrators cannot bypass this rule. (mergePullRequest)";
  const stack = await newStack({
    scenario: { checks: "pass", signatureBlock: true, adminError: denied },
  });
  await startShip(stack, ["unit-1", "unit-2"]);
  const flow = await finished(stack.card);
  const merges = assertStoppedAt(stack, flow, "merging", denied);
  assert.equal(merges.length, 2);
  assert.equal(merges[0]?.includes(ADMIN), false);
  assert.equal(merges[1]?.at(-1), ADMIN);
  assert.equal(flow.branches[0]?.admin, false);
  assert.deepEqual(
    flow.branches.map((b) => b.state),
    ["failed", "queued"],
  );
});

void test("a plain merge failure stops at merging with the first stderr line", async () => {
  const stack = await newStack({
    scenario: {
      checks: "pass",
      mergeError: "fake gh: error connecting to api.github.com\nsecond line",
    },
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  const merges = assertStoppedAt(
    stack,
    flow,
    "merging",
    "fake gh: error connecting to api.github.com",
  );
  assert.equal(merges.length, 1);
  assert.equal(flow.branches[0]?.state, "failed");
  const views = ghCalls(stack).filter(
    (a) => a[1] === "view" && a.includes("state,headRefOid"),
  );
  assert.deepEqual(
    views.map((a) => a.slice(0, 5)),
    [["pr", "view", "1", "--json", "state,headRefOid"]],
  );
});

void test("a merge that landed while the call errored counts as merged", async () => {
  const stack = await newStack({
    scenario: {
      checks: "pass",
      mergeLandsThenFails: "fake gh: error connecting to api.github.com",
    },
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.branches[0]?.state, "merged");
  assert.equal(flow.branches[0]?.admin, false);
  assert.equal(decisionsOf(stack.card.id).length, 0);
  assert.equal(await gitOutput(stack.bare, "show", "main:a.txt"), "unit-1");
});

void test("a failed merge whose PR shows another head than the checked commit stops at merging", async () => {
  const stack = await newStack({
    scenario: {
      checks: "pass",
      mergeLandsThenFails: "fake gh: boom",
      mergedHeadRefOid: "0".repeat(40),
    },
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assertStoppedAt(stack, flow, "merging", "fake gh: boom");
});

void test("an admin retry that landed while the call errored counts as merged and records the admin merge", async () => {
  const stack = await newStack({
    scenario: {
      checks: "pass",
      signatureBlock: true,
      mergeLandsThenFails: "fake gh: admin call timed out",
    },
  });
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(flow.branches[0]?.admin, true);
  assert.equal(ghCalls(stack).filter((a) => a[1] === "merge").length, 2);
});

void test("a push to the PR branch after the check makes the pinned merge fail and the flow stops", async () => {
  const stack = await newStack();
  let pushed = false;
  afterCall.hook = async (call) => {
    if (
      !pushed &&
      call.cmd === "gh" &&
      call.args[4] === "state,statusCheckRollup"
    ) {
      pushed = true;
      await pushToBranch(
        stack.bare,
        "unit-1",
        { "late.txt": "late\n" },
        "late",
      );
    }
  };
  await startShip(stack, ["unit-1"]);
  const flow = await finished(stack.card);
  assert.equal(pushed, true);
  const merges = assertStoppedAt(
    stack,
    flow,
    "merging",
    /^GraphQL: Head branch was modified/,
  );
  assert.equal(merges.length, 1);
  assert.equal(merges[0]?.includes(ADMIN), false);
  assert.equal(
    merges[0]?.at(-1),
    flow.branches[0]?.checked,
    "the merge names the checked commit",
  );
  const log = await gitOutput(stack.bare, "log", "--format=%s", "main");
  assert.equal(log.includes("feat: unit-1"), false);
});

void test("a PR closed without a merge stops at waiting_merge", async () => {
  await setPolicy({ shipRights: "open_prs" });
  try {
    const stack = await newStack({
      scenario: { checks: "pass", prState: "CLOSED" },
    });
    await startShip(stack, ["unit-1", "unit-2"]);
    const flow = await finished(stack.card);
    const merges = assertStoppedAt(
      stack,
      flow,
      "waiting_merge",
      "PR was closed without a merge",
    );
    assert.equal(merges.length, 0);
    assert.deepEqual(
      flow.branches.map((b) => b.state),
      ["failed", "queued"],
    );
  } finally {
    await setPolicy({ shipRights: "merge" });
  }
});

function storeRunning(
  stack: Stack,
  fields: Partial<ShipFlow["branches"][number]>,
): Promise<void> {
  return store.setShipFlow(stack.card.id, {
    state: "running",
    rights: "merge",
    repository: stack.repo,
    repo: null,
    orchestratorId: "orc-sbx",
    identity: ME,
    branches: [
      {
        ...branchInput("unit-1"),
        state: "queued",
        pr: null,
        checks: null,
        identity: null,
        admin: false,
        tip: null,
        checked: null,
        passed: null,
        checkSkipped: false,
        ...fields,
      },
    ],
    failedStep: null,
    reason: null,
    decisionId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  });
}

for (const state of ["checking", "merging", "waiting_merge"] as const) {
  void test(`a resumed flow at ${state} whose HEAD is not the checked commit stops with branch moved since the check`, async () => {
    const stack = await newStack();
    const tip1 = await gitOutput(stack.worktree, "rev-parse", "unit-1");
    await gitOutput(stack.worktree, "checkout", "-q", "unit-2");
    await storeRunning(stack, { state, pr: 1, tip: tip1, checked: tip1 });
    resumeShipFlows();
    const flow = await finished(stack.card);
    assertStoppedAt(stack, flow, state, "branch moved since the check");
    assert.equal(
      calls.some((c) => c.cmd === "env" || c.args[0] === "push"),
      false,
    );
    assert.deepEqual(ghCalls(stack), []);
  });
}

void test("a resumed flow at checking on a commit that passed skips the check and adopts the open PR", async () => {
  const check = countingCheck();
  const stack = await newStack({ checkCommand: check.command });
  const tip = await gitOutput(stack.worktree, "rev-parse", "unit-1");
  await gitOutput(stack.worktree, "checkout", "-q", "unit-1");
  await gitOutput(stack.worktree, "push", "-q", "origin", "unit-1");
  seedPr(stack, "unit-1", {});
  await storeRunning(stack, {
    state: "checking",
    tip,
    checked: tip,
    passed: tip,
  });
  resumeShipFlows();
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(check.runs(), 0);
  assert.equal(flow.branches[0]?.checkSkipped, true);
  assert.equal(flow.branches[0]?.pr, 7);
  const gh = ghCalls(stack);
  assert.equal(gh.filter((a) => a[1] === "create").length, 0);
  assert.deepEqual(
    gh.filter((a) => a[1] === "merge").map((a) => a[2]),
    ["7"],
  );
  assert.equal(
    calls.some((c) => c.cmd === "env"),
    false,
  );
});

void test("a resumed flow whose board rights fell to open_prs waits for the user merge and does not merge", async () => {
  await setPolicy({ shipRights: "open_prs" });
  try {
    const stack = await newStack({
      scenario: { checks: "pass", userMergesAfterPolls: 1 },
    });
    await gitOutput(stack.worktree, "checkout", "-q", "unit-1");
    await gitOutput(stack.worktree, "push", "-q", "origin", "unit-1");
    const tip1 = await gitOutput(stack.worktree, "rev-parse", "unit-1");
    seedPr(stack, "unit-1", {});
    await storeRunning(stack, {
      state: "merging",
      pr: 7,
      checks: "passed",
      tip: tip1,
      checked: tip1,
    });
    resumeShipFlows();
    const flow = await finished(stack.card);
    assert.equal(flow.state, "done", flow.reason ?? "");
    assert.equal(flow.rights, "open_prs");
    assert.deepEqual(
      flow.branches.map((b) => [b.state, b.pr, b.admin]),
      [["merged", 7, false]],
    );
    assert.equal(
      ghCalls(stack).some((a) => a[1] === "merge"),
      false,
    );
    assert.equal(store.getCard(stack.card.id)?.column, "in_progress");
  } finally {
    await setPolicy({ shipRights: "merge" });
  }
});

void test("two overlapping start_ship calls on one board start one flow and refuse the other", async () => {
  const stack = await newStack();
  const other = await startedGroup(store, {
    board: SBX,
    workspacePath: path.dirname(stack.worktree),
    repos: [{ path: stack.repo, base: "main" }],
  });
  await store.setLoopProgress(
    other.g.id,
    progress(["built, awaiting /ship", "shipped"]),
  );
  const input = { repository: stack.repo, branches: [branchInput("unit-1")] };
  const results = await Promise.allSettled([
    startShipFlow(CALLER, store.getCard(stack.card.id)!, input),
    startShipFlow(CALLER, store.getCard(other.g.id)!, input),
  ]);
  const [first, second] = results;
  assert.equal(first?.status, "fulfilled");
  assert.ok(second?.status === "rejected");
  const refusal = second.reason as HttpError;
  assert.equal(refusal.status, 409);
  assert.equal(refusal.code, "ship-flow-running");
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
  assert.equal(store.getCard(other.g.id)?.shipFlow, undefined);
  assert.equal(ghCalls(stack).filter((a) => a[1] === "create").length, 1);
});

void test("startShip treats a ticket card with no launch and a session branch as a single card: Done is already-shipped, Inbox is card-not-done, and no branch, a group member or a review card is not-group-card", async () => {
  const stack = await newStack();
  const base = { ...store.getCard(stack.card.id)! };
  delete base.loopProgress;
  const ticket = {
    ...base,
    source: "local",
    launch: undefined,
    branch: "unit-1",
  };
  await refusedCard(
    { ...ticket, column: "done" },
    stack,
    "unit-1",
    409,
    "already-shipped",
  );
  await refusedCard(
    { ...ticket, column: "inbox" },
    stack,
    "unit-1",
    409,
    "card-not-done",
  );
  await refusedCard(
    { ...ticket, column: "agent_done", branch: undefined },
    stack,
    "unit-1",
    400,
    "not-group-card",
  );
  await refusedCard(
    { ...ticket, column: "agent_done", groupId: "SBX-999" },
    stack,
    "unit-1",
    400,
    "not-group-card",
  );
  await refusedCard(
    {
      ...ticket,
      column: "agent_done",
      reviewPr: {
        repo: "acme/app",
        number: 7,
        url: "https://github.com/acme/app/pull/7",
        head: "feat/x",
        base: "main",
      },
    },
    stack,
    "unit-1",
    400,
    "not-group-card",
  );
  assert.deepEqual(calls, []);
});

const closedEngine = {
  active: true,
  iteration: 3,
  sessionId: null,
  handoffPending: false,
  startedAt: null,
  closed: true,
};

function needsInputTicket(stack: Stack, loopProgress?: LoopProgress): Card {
  const base = { ...store.getCard(stack.card.id)! };
  delete base.loopProgress;
  return {
    ...base,
    source: "local",
    launch: undefined,
    branch: "unit-1",
    column: "needs_input",
    ...(loopProgress ? { loopProgress } : {}),
  };
}

void test("startShip ships a ticket card in Needs input whose engine is closed and loop is complete", async () => {
  const stack = await newStack();
  const card = needsInputTicket(stack, progress(["shipped"], closedEngine));
  const started = await startShipFlow(CALLER, card, {
    repository: stack.repo,
    branches: [branchInput("unit-1")],
  });
  assert.equal(started.state, "running");
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
});

void test("startShip refuses a ticket card in Needs input with an open engine as engine-not-closed", async () => {
  const stack = await newStack();
  const card = needsInputTicket(
    stack,
    progress(["shipped"], { ...closedEngine, closed: false }),
  );
  await refusedCard(card, stack, "unit-1", 409, "engine-not-closed");
  assert.deepEqual(calls, []);
});

void test("startShip refuses a ticket card in Needs input as card-not-done when its loop is still running or has no progress", async () => {
  const stack = await newStack();
  const running = needsInputTicket(
    stack,
    progress(["shipped"], closedEngine, "running"),
  );
  await refusedCard(running, stack, "unit-1", 409, "card-not-done");
  await refusedCard(
    needsInputTicket(stack),
    stack,
    "unit-1",
    409,
    "card-not-done",
  );
  assert.deepEqual(calls, []);
});

void test("startShip keeps the worktree check for a ticket card in Needs input with a closed engine and complete loop", async () => {
  const stack = await newStack();
  const card = needsInputTicket(stack, progress(["shipped"], closedEngine));
  const untracked = path.join(stack.worktree, "stray.txt");
  fs.writeFileSync(untracked, "x\n");
  try {
    await refusedCard(card, stack, "unit-1", 409, "worktree-dirty");
  } finally {
    fs.rmSync(untracked, { force: true });
  }
});

function staleLoopTicket(
  stack: Stack,
  playbook: string | undefined,
  engine: LoopProgress["engine"] = null,
  status: LoopUnitStatus = "not started",
): Card {
  const base = { ...store.getCard(stack.card.id)! };
  return {
    ...base,
    source: "local",
    launch: { direction: "", ...(playbook ? { playbook } : {}) },
    branch: "unit-1",
    column: "agent_done",
    loopProgress: progress(
      [status],
      engine,
      status === "not started" ? "not_started" : "running",
    ),
  };
}

void test("startShip ships a ticket card in Agent done whose stale loop record has no engine and whose playbook is not a loop playbook", async () => {
  const stack = await newStack();
  const card = staleLoopTicket(stack, "Build with subagents");
  const started = await startShipFlow(CALLER, card, {
    repository: stack.repo,
    branches: [branchInput("unit-1")],
  });
  assert.equal(started.state, "running");
  const flow = await finished(stack.card);
  assert.equal(flow.state, "done", flow.reason ?? "");
});

void test("startShip still refuses loop-not-finished for an unfinished loop with an engine, gate evidence, a loop playbook or no playbook name", async () => {
  const stack = await newStack();
  await refusedCard(
    staleLoopTicket(stack, "Build with subagents", closedEngine),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  await refusedCard(
    staleLoopTicket(stack, "Build with subagents", null, "in progress"),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  await refusedCard(
    staleLoopTicket(stack, "PRD + Ralph Loop"),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  await refusedCard(
    staleLoopTicket(stack, "PRD + Ralph"),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  await refusedCard(
    staleLoopTicket(stack, " "),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  await refusedCard(
    staleLoopTicket(stack, undefined),
    stack,
    "unit-1",
    409,
    "loop-not-finished",
  );
  assert.deepEqual(calls, []);
});

type RunOptions = Parameters<typeof shipTools.run>[2];

/**
 * Replace the check call with one that ends only when `finish` is called or its signal aborts.
 *
 * @remarks The returned `opts` is the options object the check passed, so a test can feed slot
 * gate lines to `onStderr` and read the abort state of `signal`.
 */
function heldCheck(): {
  opts: () => NonNullable<RunOptions>;
  finish: (err?: Error) => void;
  restore: () => void;
} {
  const saved = shipTools.run;
  let seen: RunOptions;
  let settle: (err?: Error) => void = () => {};
  shipTools.run = (_cmd, _args, opts) => {
    seen = opts;
    return new Promise((resolve, reject) => {
      settle = (err) =>
        err ? reject(err) : resolve({ stdout: "", stderr: "" });
      opts?.signal?.addEventListener("abort", () =>
        reject(new Error("aborted")),
      );
    });
  };
  return {
    opts: () => seen!,
    finish: (err) => settle(err),
    restore: () => {
      shipTools.run = saved;
    },
  };
}

const WAITING = "with-check-slot: waiting for a free slot, holders: 42 (/l)\n";

void test("a check that waits 40 minutes for the slot and runs 5 minutes passes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    check.opts().onStderr?.(WAITING);
    t.mock.timers.tick(40 * 60_000);
    check.opts().onStderr?.("with-check-slot: acq");
    check.opts().onStderr?.("uired\n");
    t.mock.timers.tick(5 * 60_000);
    check.finish();
    await done;
    assert.equal(check.opts().signal?.aborted, false);
    assert.equal(check.opts().timeout, 5400_000 + 30 * 60_000);
  } finally {
    check.restore();
  }
});

void test("a check that waits 25 minutes for the slot and runs 20 minutes passes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    check.opts().onStderr?.(WAITING);
    t.mock.timers.tick(25 * 60_000);
    check.opts().onStderr?.("with-check-slot: acquired\n");
    t.mock.timers.tick(20 * 60_000);
    check.finish();
    await done;
    assert.equal(check.opts().signal?.aborted, false);
  } finally {
    check.restore();
  }
});

void test("a check that holds the slot 31 minutes fails", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    check.opts().onStderr?.(WAITING + "with-check-slot: acquired\n");
    t.mock.timers.tick(31 * 60_000);
    await assert.rejects(done, /timed out after 30 minutes in the check slot/);
  } finally {
    check.restore();
  }
});

void test("a failed check reason holds the output tail without the slot gate lines", async () => {
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    check.finish(
      Object.assign(new Error("Command failed: env"), {
        stderr: WAITING + "with-check-slot: acquired\nlint: 2 problems\n",
      }),
    );
    await assert.rejects(done, {
      message:
        "check command failed at step npm with exit code unknown:\nlint: 2 problems",
    });
  } finally {
    check.restore();
  }
});

void test("a failed check reason names the failing step, the exit code and the failing test after a warning", async () => {
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    const warning = "[boundaries][warning]: Detected legacy selector syntax";
    check.opts().onStderr?.(`${warning}\n`);
    check
      .opts()
      .onStdout?.(
        "\n> @theyashgupta/dispatch@1.0.0 test\n> node scripts/run-tests.mjs unit\n\n",
      );
    check
      .opts()
      .onStdout?.("\u001b[31mnot ok 12 - ship flow adopts the PR\u001b[39m\n");
    check.finish(Object.assign(new Error("Command failed: env"), { code: 1 }));
    await assert.rejects(done, (err: Error) => {
      assert.ok(
        err.message.startsWith(
          "check command failed at step test with exit code 1:",
        ),
      );
      assert.ok(err.message.includes("not ok 12 - ship flow adopts the PR"));
      assert.equal(err.message.includes("\u001b"), false);
      assert.ok(err.message.includes(warning));
      return true;
    });
  } finally {
    check.restore();
  }
});

void test("a failed check reason keeps only the last 40 lines and at most 4000 characters", async () => {
  const check = heldCheck();
  try {
    const done = runCheck("/sbx", ["npm", "run", "check"]);
    for (let i = 1; i <= 100; i++) {
      check
        .opts()
        .onStdout?.(`line ${String(i).padStart(3, "0")} ${"x".repeat(193)}\n`);
    }
    check.finish(Object.assign(new Error("Command failed: env"), { code: 2 }));
    await assert.rejects(done, (err: Error) => {
      assert.ok(err.message.length <= 4000);
      assert.ok(
        err.message.startsWith(
          "check command failed at step npm with exit code 2:",
        ),
      );
      assert.ok(err.message.includes("line 100 "));
      assert.ok(!err.message.includes("line 001 "));
      return true;
    });
  } finally {
    check.restore();
  }
});
