/**
 * Taste pass sandbox (LOCAL-243): boots the built server on its own data folder, HOME and tmux
 * server with seeded demo data, the way the release demos and the visual tests do it.
 *
 * Usage: node docs/design/taste-pass/harness/sandbox.mjs <port> <data-dir>
 * The data dir must not exist yet. SIGTERM stops the server and the private tmux server.
 */
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const port = Number(process.argv[2]);
const dir = resolve(process.argv[3]);
if (!(port > 48900)) throw new Error("port must be above 48900");
if (existsSync(dir)) throw new Error(`${dir} exists, pick a fresh folder`);
const now = Date.parse("2026-12-01T15:00:00.000Z");
const ENTRY = resolve(
  import.meta.dirname,
  "../../../../dist/server/bootstrap/index.js",
);
const STRIPPED_PREFIXES = ["DISPATCH_", "CLAUDE_", "ANTHROPIC_"];
const STRIPPED_NAMES = new Set(["TMUX", "TMUX_PANE", "NODE_ENV"]);
const TMUX_SOCKET = `dsp-${createHash("sha256").update(dir).digest("hex").slice(0, 12)}`;

/** Resolve when nothing listens on the port. */
function assertPortFree() {
  return new Promise((ok, fail) => {
    const probe = createServer();
    probe.once("error", () => fail(new Error(`port ${port} is in use`)));
    probe.listen(port, "127.0.0.1", () => probe.close(ok));
  });
}

/** Start the built server with an env stripped of every Dispatch, Claude and tmux variable. */
function boot(stdio) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      STRIPPED_NAMES.has(key) ||
      STRIPPED_PREFIXES.some((p) => key.startsWith(p))
    )
      continue;
    env[key] = value;
  }
  return spawn(process.execPath, [ENTRY], {
    env: {
      ...env,
      PATH: `${join(dir, "bin")}:${env.PATH}`,
      DISPATCH_DIR: dir,
      DISPATCH_MEMORY_SAMPLE_FILE: join(dir, "no-memory-sample.json"),
      DISPATCH_USAGE_URL: "http://127.0.0.1:1",
      HOME: join(dir, "home"),
      NODE_ENV: "production",
    },
    stdio,
  });
}

/** Poll the board endpoint until it answers. */
async function waitReady() {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    const res = await fetch(`http://127.0.0.1:${port}/api/board`).catch(
      () => null,
    );
    await res?.body?.cancel();
    if (res?.ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server on ${port} not ready`);
}

const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
/** One ORC board card: a group with loop progress, or a local ticket. */
function orcCard(id, title, column, minutesAgo, source, extra) {
  return {
    id,
    issueId: id,
    identifier: id,
    title,
    description: null,
    priority: 0,
    column,
    updatedAt: iso(minutesAgo),
    source,
    memberIds: [],
    boardKey: "ORC",
    ...extra,
  };
}

/** One session record with the supervisor state and the meters the dashboard reads. */
function orcSession(id, minutesAgo, extra) {
  return {
    id,
    createdAt: iso(minutesAgo + 130),
    updatedAt: iso(minutesAgo),
    claudeAccountId: "default",
    stateSince: iso(minutesAgo),
    model: "opus",
    metersAt: iso(1),
    ...extra,
  };
}

/** One loop unit whose first `passed` phases hold a passing gate and whose next phase holds a failing one when `failed` is set. */
function orcUnit(
  number,
  title,
  status,
  phaseTotal,
  passed,
  minutesAgo,
  failed,
) {
  const phases = [];
  for (let n = 1; n <= passed; n++)
    phases.push({
      number: n,
      name: `Phase ${n}`,
      gate: "pass",
      attempts: 1,
      passedAt: iso(minutesAgo + (passed - n) * 12),
      retryBudget: 2,
    });
  if (failed)
    phases.push({
      number: passed + 1,
      name: `Phase ${passed + 1}`,
      gate: "fail",
      attempts: 2,
      passedAt: null,
      retryBudget: 3,
    });
  return {
    number,
    ticket: `ORC-${10 + number}`,
    title,
    status,
    statusText: status,
    branch: `feat/ORC-${10 + number}-unit-${number}`,
    commit: null,
    prdPath: null,
    phaseTotal,
    phases,
  };
}

/** The loop model of a group card in the shape the progress reader stores. */
function orcLoop(slug, units, completion, currentUnit, currentPhase, lastGate) {
  return {
    slug,
    roadmapFile: "ROADMAP.md",
    units,
    engine: null,
    completion,
    summary: {
      unitsDone: units.filter((u) => u.status === "shipped").length,
      unitsTotal: units.length,
      currentUnit,
      currentPhase,
      lastGate,
    },
    warnings: [],
    readAt: iso(1),
  };
}

/**
 * Write the second board, ORC, with a main orchestrator, running loops, session states, open decisions, events and costs.
 *
 * @remarks The group cards have no workspace path, so the loop progress reader never replaces the stored loop model.
 */
function seedOrchestrated(db) {
  const policy = {
    roadmapApproval: "ask",
    concurrencyCap: 3,
    loopModel: null,
    orchestratorModel: "opus",
    handoffPercent: 50,
    handoffHardPercent: 80,
    usageLimit: "wait",
    shipRights: "open_prs",
    budgetPerGroup: 20,
    supervisor: "off",
  };
  const orchestrators = [
    {
      id: "orch-main",
      name: "Main",
      role: "main",
      scope: { groupIds: [], ticketIds: [] },
      policyOverride: {},
      cardId: null,
      state: "stopped",
      createdAt: iso(600),
    },
  ];
  db.prepare(
    "INSERT OR REPLACE INTO boards (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, created_at, archived, orchestrators) VALUES ('ORC', 'Orchestrated', NULL, '[]', '[]', NULL, ?, ?, 0, ?)",
  ).run(JSON.stringify(policy), iso(600), JSON.stringify(orchestrators));

  const gate = (unit, phase, result, minutesAgo) => ({
    unit,
    phase,
    result,
    at: iso(minutesAgo),
  });
  const branch = (name, state, pr, checks) => ({
    name,
    title: name,
    body: "",
    state,
    pr,
    checks,
    identity: state === "merged" ? "passed" : null,
    admin: false,
    tip: null,
    checked: null,
  });
  const group = (id, title, column, minutesAgo, extra) =>
    orcCard(id, title, column, minutesAgo, "group", extra);
  const ticket = (id, title, column, minutesAgo, extra = {}) =>
    orcCard(id, title, column, minutesAgo, "local", extra);
  const cards = [
    group("GROUP-21", "Billing migration", "in_progress", 4, {
      memberIds: ["ORC-121", "ORC-122", "ORC-123"],
      loopProgress: orcLoop(
        "billing",
        [
          orcUnit(1, "Schema", "shipped", 6, 6, 200),
          orcUnit(2, "Backfill", "in progress", 9, 3, 6),
          orcUnit(3, "Cutover", "not started", 5, 0, 0),
        ],
        "running",
        2,
        { number: 4, name: "Phase 4" },
        gate(2, 3, "pass", 6),
      ),
      sessions: [
        orcSession("s21", 4, {
          state: "working",
          cost: 6.4,
          contextPercent: 42,
          usage: { fiveHourPercent: 31, sevenDayPercent: 48 },
        }),
      ],
      activeSessionId: "s21",
    }),
    group("GROUP-22", "Search indexing", "needs_input", 14, {
      statusReason: "Reindex the archive first, or ship the new analyzer?",
      loopProgress: orcLoop(
        "search",
        [
          orcUnit(1, "Analyzer", "in progress", 8, 4, 40, true),
          orcUnit(2, "Reindex", "not started", 6, 0, 0),
        ],
        "running",
        1,
        { number: 5, name: "Phase 5" },
        gate(1, 5, "fail", 20),
      ),
      sessions: [
        orcSession("s22", 14, {
          state: "needs_input",
          cost: 11.2,
          contextPercent: 66,
          usage: { fiveHourPercent: 31, sevenDayPercent: 48 },
        }),
      ],
      activeSessionId: "s22",
    }),
    group("GROUP-23", "Docs overhaul", "in_review", 90, {
      loopProgress: orcLoop(
        "docs",
        [
          orcUnit(1, "Guide", "shipped", 4, 4, 300),
          orcUnit(2, "Reference", "built, awaiting /ship", 4, 4, 150),
        ],
        "complete",
        null,
        null,
        gate(2, 4, "pass", 150),
      ),
      shipFlow: {
        state: "running",
        rights: "open_prs",
        repository: "/tmp/repo",
        repo: null,
        orchestratorId: "orch-main",
        identity: { name: "Dispatch", email: "dispatch@example.invalid" },
        branches: [
          branch("feat/ORC-11-unit-1", "merged", 41, "passed"),
          branch("feat/ORC-12-unit-2", "waiting_checks", 42, "pending"),
          branch("test/docs-specs", "queued", null, null),
        ],
        failedStep: null,
        reason: null,
        decisionId: null,
        startedAt: iso(50),
        finishedAt: null,
      },
      sessions: [orcSession("s23", 90, { cost: 3.5, contextPercent: 18 })],
      activeSessionId: "s23",
    }),
    group("GROUP-24", "Auth cleanup", "in_progress", 35, {
      loopProgress: orcLoop(
        "auth",
        [
          orcUnit(1, "Tokens", "in progress", 7, 2, 30),
          orcUnit(2, "Sessions", "not started", 5, 0, 0),
        ],
        "running",
        1,
        { number: 3, name: "Phase 3" },
        gate(1, 2, "pass", 30),
      ),
      sessions: [
        orcSession("s24", 35, {
          state: "stale",
          cost: 8.9,
          contextPercent: 38,
          usage: { fiveHourPercent: 31, sevenDayPercent: 48 },
        }),
      ],
      activeSessionId: "s24",
    }),
    group("GROUP-25", "Export service", "needs_input", 25, {
      memberIds: ["ORC-124"],
      sessions: [
        orcSession("s25", 25, {
          state: "needs_input",
          stateReason: "usage_stop",
          cost: 9.8,
          contextPercent: 51,
        }),
      ],
      activeSessionId: "s25",
    }),
    ticket("ORC-101", "Permission prompt ticket", "in_progress", 21, {
      sessions: [orcSession("s101", 21, { state: "permission_prompt" })],
      activeSessionId: "s101",
    }),
    ticket("ORC-102", "Todo by the orchestrator", "todo", 60, {
      createdByOrchestrator: "orch-main",
    }),
    ticket("ORC-103", "Plain todo ticket", "todo", 70),
    ticket("ORC-104", "Agent done ticket", "agent_done", 45, {
      createdByOrchestrator: "orch-main",
    }),
    ticket("ORC-105", "Parked ticket", "parked", 300),
    ticket("ORC-106", "Done ticket", "done", 500),
    ticket("ORC-121", "Billing schema tickets", "in_progress", 30, {
      groupId: "GROUP-21",
    }),
    ticket("ORC-122", "Billing backfill job", "agent_done", 40, {
      groupId: "GROUP-21",
    }),
    ticket("ORC-123", "Billing cutover runbook", "in_progress", 20, {
      groupId: "GROUP-21",
      loopProgress: orcLoop(
        "cutover",
        [orcUnit(1, "Runbook", "in progress", 4, 1, 40, true)],
        "running",
        1,
        { number: 2, name: "Phase 2" },
        gate(1, 2, "fail", 20),
      ),
    }),
    ticket("ORC-124", "Export format spec", "todo", 25, {
      groupId: "GROUP-25",
    }),
  ];
  const insertCard = db.prepare(
    "INSERT OR REPLACE INTO cards (id, data, board_key) VALUES (?, ?, 'ORC')",
  );
  for (const c of cards) insertCard.run(c.id, JSON.stringify(c));

  const decision = (id, cardId, question, minutesAgo, recommended, labelA) => ({
    id,
    boardKey: "ORC",
    cardId,
    orchestratorId: "orch-main",
    kind: "ruling",
    question,
    options: [
      { id: "a", label: labelA },
      { id: "b", label: "Option B" },
    ],
    recommendedOptionId: recommended,
    state: "open",
    answer: null,
    createdAt: iso(minutesAgo),
    answeredAt: null,
  });
  const decisions = [
    decision(
      "dec-orc-1",
      "GROUP-22",
      "Retry the Phase 5 gate now, or send GROUP-22 a fix instruction first?",
      12,
      "a",
      "Retry the Phase 5 gate now, then send GROUP-22 the fix after",
    ),
    decision(
      "dec-orc-2",
      "GROUP-21",
      "Backfill in one pass, or in batches of 10 000 rows?",
      30,
      null,
      "Option A",
    ),
  ];
  const insertDecision = db.prepare(
    "INSERT OR REPLACE INTO decision_items (id, board_key, state, data) VALUES (?, 'ORC', 'open', ?)",
  );
  for (const d of decisions) insertDecision.run(d.id, JSON.stringify(d));

  const events = [
    [
      "GROUP-23",
      "s23",
      "loop_gate",
      { unit: 2, phase: 4, result: "pass" },
      150,
    ],
    ["GROUP-21", "s21", "loop_gate", { unit: 2, phase: 3, result: "pass" }, 6],
    ["GROUP-22", "s22", "loop_gate", { unit: 1, phase: 5, result: "fail" }, 20],
    ["GROUP-21", "s21", "supervisor_action", { action: "continue" }, 52],
    ["GROUP-24", "s24", "supervisor_action", { action: "nudge" }, 33],
    ["GROUP-25", "s25", "supervisor_action", { action: "limit_wait" }, 25],
    [
      "ORC-101",
      "s101",
      "supervisor_state",
      {
        from: "working",
        to: "permission_prompt",
        evidence: "Allow WebFetch: docs.github.com?",
      },
      21,
    ],
    [
      "GROUP-22",
      null,
      "tool_call",
      {
        orchestratorId: "orch-main",
        tool: "create_decision_item",
        args: {},
        status: 201,
        result: "created",
      },
      12,
    ],
    ["GROUP-22", null, "decision_raised", { decisionId: "dec-orc-1" }, 12],
  ];
  const insertEvent = db.prepare(
    "INSERT INTO orchestration_events (board_key, card_id, session_id, kind, data, ts) VALUES ('ORC', ?, ?, ?, ?, ?)",
  );
  for (const [cardId, sessionId, kind, data, minutesAgo] of events)
    insertEvent.run(
      cardId,
      sessionId,
      kind,
      JSON.stringify(data),
      iso(minutesAgo),
    );
}

/** Merge the sync time and the given fields into the store meta row. */
function writeMeta(db, extra) {
  const meta = JSON.parse(
    db.prepare("SELECT data FROM meta WHERE id = 0").get()?.data ?? "{}",
  );
  db.prepare(
    "INSERT INTO meta (id, data) VALUES (0, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
  ).run(JSON.stringify({ ...meta, syncedAt: iso(1), ...extra }));
}

const TEAM = { id: "team-app", key: "APP", name: "App" };
const STATES = {
  backlog: {
    id: "st-backlog",
    name: "Backlog",
    type: "backlog",
    color: "#bec2c8",
  },
  todo: { id: "st-todo", name: "Todo", type: "unstarted", color: "#e2e2e2" },
  progress: {
    id: "st-progress",
    name: "In Progress",
    type: "started",
    color: "#f2c94c",
  },
  review: {
    id: "st-review",
    name: "In Review",
    type: "started",
    color: "#0f783c",
  },
  done: { id: "st-done", name: "Done", type: "completed", color: "#5e6ad2" },
};

/** One Linear card on the LOCAL board. */
function linear(id, identifier, title, column, minutesAgo, state, extra = {}) {
  return {
    id,
    issueId: `${id}-issue`,
    identifier,
    title,
    description: `${title}.\n\nAcceptance: the change ships behind no flag and the existing tests stay green. Notes from the triage call are in the thread below.`,
    url: `https://linear.app/acme/issue/${identifier}`,
    project: { id: "proj-delivery", name: "Delivery reliability" },
    linearState: STATES[state],
    team: TEAM,
    cycle: 14,
    assignee: { id: "u-ana", name: "Ana Lima" },
    priority: 2,
    column,
    source: "linear",
    updatedAt: iso(minutesAgo),
    columnSince: iso(minutesAgo),
    ...extra,
  };
}

/** One session record whose workspace folder exists on disk. */
function session(cardIdent, n, minutesAgo, extra = {}) {
  const workspacePath = join(dir, "workspaces", cardIdent);
  mkdirSync(workspacePath, { recursive: true });
  return {
    id: `${cardIdent}-s${n}`,
    createdAt: iso(minutesAgo + 60),
    updatedAt: iso(minutesAgo),
    hookToken: String(n).repeat(64),
    workspacePath,
    workspace: {
      folder: join(dir, "repos"),
      repos: [{ path: join(dir, "repos", "app"), base: "main" }],
    },
    branch: `${cardIdent}`,
    claudeAccountId: "default",
    model: "opus",
    metersAt: iso(1),
    ...extra,
  };
}

/** Attach sessions to a card and project the active one onto the flat fields. */
function withSessions(c, sessions, extra = {}) {
  const active = sessions[sessions.length - 1];
  return {
    ...c,
    sessions,
    activeSessionId: active.id,
    nextSessionOrdinal: sessions.length + 1,
    hookToken: active.hookToken,
    workspacePath: active.workspacePath,
    workspace: active.workspace,
    branch: active.branch,
    ...(active.tmuxSession ? { tmuxSession: active.tmuxSession } : {}),
    ...(active.prs ? { prs: active.prs } : {}),
    claudeSessionId: `${c.identifier}-claude`,
    ...extra,
  };
}

const comment = (id, author, minutesAgo, body) => ({
  id,
  author,
  createdAt: iso(minutesAgo),
  body,
});

/** Write the LOCAL board rows: every column, a group, PRs, needs input, a lost session, Linear and local cards. */
function seedLocalRows() {
  const db = new DatabaseSync(join(dir, "board.db"));
  const pr = (number, title, state, ci, isDraft = false) => ({
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    title,
    state,
    isDraft,
    ci,
    repo: "acme/app",
  });
  const members = ["APP-121", "APP-122", "APP-123"];
  const cards = [
    linear(
      "APP-140",
      "APP-140",
      "Rate limit the public search endpoint",
      "inbox",
      25,
      "backlog",
      { priority: 3 },
    ),
    {
      id: "LOCAL-7",
      issueId: "LOCAL-7",
      identifier: "LOCAL-7",
      title: "Write the migration note for the v2 tokens",
      description: "Short note for the changelog. Link the token rename PR.",
      priority: 0,
      column: "inbox",
      source: "local",
      updatedAt: iso(50),
    },
    linear(
      "APP-131",
      "APP-131",
      "Show the failing check name on the PR chip",
      "todo",
      40,
      "todo",
      {
        comments: [
          comment(
            "c1",
            "Ana Lima",
            300,
            "The chip only says failing. Can we name the check, like lint or e2e?",
          ),
          comment(
            "c2",
            "Marco Rossi",
            240,
            "Yes. Take the first failing check from the GitHub checks API, no extra call.",
          ),
        ],
        commentCount: 2,
      },
    ),
    linear(
      "APP-132",
      "APP-132",
      "Retry a flaky check once before marking the PR red",
      "todo",
      45,
      "todo",
      {
        priority: 3,
        blockedBy: ["APP-131"],
      },
    ),
    linear(
      "APP-133",
      "APP-133",
      "Move webhook secrets to the vault",
      "todo",
      15,
      "todo",
      {
        priority: 1,
        startError: {
          step: "worktree",
          stderr:
            "fatal: 'APP-133' is already checked out at '/Users/ana/work/app-APP-133'",
          variant: "branch-conflict",
        },
      },
    ),
    {
      id: "GROUP-1",
      issueId: "GROUP-1",
      identifier: "GROUP-1",
      title: "Webhook delivery rework",
      description: null,
      priority: 0,
      column: "todo",
      updatedAt: iso(60),
      source: "group",
      memberIds: members,
    },
    ...members.map((id, i) =>
      linear(
        id,
        id,
        [
          "Queue deliveries in a table",
          "Back off on 429 and 503",
          "Show the last delivery on the endpoint page",
        ][i],
        "todo",
        60,
        "todo",
        { groupId: "GROUP-1" },
      ),
    ),
    withSessions(
      linear(
        "APP-118",
        "APP-118",
        "Add signed retries to webhook delivery",
        "in_progress",
        3,
        "progress",
        {
          state: "working",
          stateSince: iso(3),
          contextPercent: 42,
          cost: 3.18,
        },
      ),
      [
        session("APP-118", 1, 200, { builtFrom: undefined }),
        session("APP-118", 2, 3, {
          tmuxSession: "dsp-APP-118",
          state: "working",
          stateSince: iso(3),
          contextPercent: 42,
          cost: 3.18,
          prs: [
            pr(
              412,
              "Add signed retries to webhook delivery",
              "open",
              "pending",
              true,
            ),
          ],
          builtFrom: "APP-118-s1",
        }),
      ],
    ),
    withSessions(
      linear(
        "APP-119",
        "APP-119",
        "Cap retries per endpoint",
        "needs_input",
        8,
        "progress",
        {
          statusReason:
            "Should the cap be 3 or 5 retries per hour? The ticket says both.",
          state: "needs_input",
          stateSince: iso(8),
          contextPercent: 61,
          cost: 2.4,
        },
      ),
      [
        session("APP-119", 1, 8, {
          tmuxSession: "dsp-APP-119",
          state: "needs_input",
          stateSince: iso(8),
          contextPercent: 61,
          cost: 2.4,
        }),
      ],
    ),
    withSessions(
      linear(
        "APP-115",
        "APP-115",
        "Log the delivery attempt id in every retry",
        "agent_done",
        20,
        "progress",
        {
          statusReason: "Finished. PR 409 is open and the checks pass.",
        },
      ),
      [
        session("APP-115", 1, 20, {
          prs: [
            pr(
              409,
              "Log the delivery attempt id in every retry",
              "open",
              "pass",
            ),
          ],
        }),
      ],
      { sessionLost: true },
    ),
    withSessions(
      linear(
        "APP-116",
        "APP-116",
        "Drop the legacy webhook signer",
        "in_progress",
        95,
        "progress",
        {},
      ),
      [session("APP-116", 1, 95, {})],
      { sessionLost: true },
    ),
    withSessions(
      linear(
        "APP-110",
        "APP-110",
        "Return 410 for deleted endpoints",
        "in_review",
        120,
        "review",
        {},
      ),
      [
        session("APP-110", 1, 120, {
          prs: [pr(401, "Return 410 for deleted endpoints", "open", "fail")],
        }),
      ],
      { sessionLost: true },
    ),
    {
      id: "REVIEW-77",
      issueId: "REVIEW-77",
      identifier: "REVIEW-77",
      title: "Review acme/app#405: batch the delivery log writes",
      description: "Review request from Marco Rossi.",
      priority: 0,
      column: "in_review",
      source: "review",
      updatedAt: iso(70),
      reviewPr: {
        repo: "acme/app",
        number: 405,
        url: "https://github.com/acme/app/pull/405",
        head: "batch-log-writes",
        base: "main",
      },
      statusReason:
        "Review verdict: request changes, the batch size is not bounded",
    },
    linear(
      "APP-101",
      "APP-101",
      "Per-tenant webhook dashboards",
      "parked",
      2000,
      "backlog",
      { priority: 4 },
    ),
    linear(
      "APP-099",
      "APP-099",
      "Sign webhook payloads with HMAC SHA-256",
      "done",
      3000,
      "done",
      {},
    ),
    withSessions(
      linear(
        "APP-104",
        "APP-104",
        "Rotate the signing key without downtime",
        "done",
        400,
        "done",
        {},
      ),
      [
        session("APP-104", 1, 400, {
          prs: [
            pr(
              398,
              "Rotate the signing key without downtime",
              "merged",
              "pass",
            ),
          ],
        }),
      ],
      { sessionLost: true },
    ),
  ];
  const insertCard = db.prepare(
    "INSERT OR REPLACE INTO cards (id, data) VALUES (?, ?)",
  );
  for (const c of cards) insertCard.run(c.id, JSON.stringify(c));
  const item = (
    id,
    source,
    type,
    title,
    minutesAgo,
    meta,
    state = "unread",
  ) => ({
    id,
    source,
    type,
    title,
    snippet: `${title}.`,
    url: `https://example.com/${encodeURIComponent(id)}`,
    createdAt: iso(minutesAgo),
    priority: 50,
    state,
    meta,
  });
  const items = [
    item(
      "github:acme/app#405",
      "github",
      "pr_review",
      "Batch the delivery log writes",
      70,
      {
        repo: "acme/app",
        number: "405",
        author: "marco-rossi",
        draft: "false",
        category: "review",
      },
    ),
    item(
      "github:acme/app#412",
      "github",
      "pr_authored",
      "Add signed retries to webhook delivery",
      3,
      {
        repo: "acme/app",
        number: "412",
        author: "ana-lima",
        draft: "true",
        category: "authored",
      },
    ),
    item(
      "sentry:1",
      "sentry",
      "error",
      "TypeError: Cannot read properties of undefined (reading 'secret')",
      25,
      {
        org: "acme",
        project: "api",
        level: "error",
        count: "38",
        userCount: "6",
        culprit: "webhooks/sign.ts in signPayload",
        shortId: "API-3F",
        category: "unresolved",
      },
    ),
    item(
      "slack:C1:1",
      "slack",
      "mention",
      "Marco in #webhooks: is the retry cap 3 or 5?",
      9,
      {
        channel: "C1",
        channelName: "webhooks",
        author: "Marco Rossi",
        authorId: "U1",
        ts: "1",
        conversation: "channel",
      },
    ),
    item(
      "slack:D1:2",
      "slack",
      "dm",
      "Priya: can you look at the 503 spike after lunch",
      140,
      {
        channel: "D1",
        channelName: "Priya Shah",
        author: "Priya Shah",
        authorId: "U2",
        ts: "2",
        conversation: "dm",
      },
      "read",
    ),
  ];
  const insertItem = db.prepare(
    "INSERT OR REPLACE INTO items (id, source, state, data) VALUES (?, ?, ?, ?)",
  );
  for (const i of items)
    insertItem.run(i.id, i.source, i.state, JSON.stringify(i));
  writeMeta(db, { groupTicketCounter: 1 });
  seedOrchestrated(db);
  db.close();
}

/** Start one detached tmux session on the sandbox's private tmux server. */
function tmuxSession(name, lines) {
  const script = join(dir, "bin", `${name}.sh`);
  writeFileSync(
    script,
    `#!/bin/sh\nprintf '%s\\n' ${lines.map((l) => `'${l.replace(/'/g, "")}'`).join(" ")}\nexec sleep 86400\n`,
  );
  chmodSync(script, 0o755);
  execFileSync("tmux", [
    "-L",
    TMUX_SOCKET,
    "new-session",
    "-d",
    "-s",
    name,
    "-x",
    "160",
    "-y",
    "48",
    script,
  ]);
}

await assertPortFree();
for (const sub of ["home", "bin", "workspaces", "repos/app"])
  mkdirSync(join(dir, sub), { recursive: true });
writeFileSync(
  join(dir, "bin", "claude"),
  '#!/bin/sh\nDASH=-\nif [ "${1:-}" = "-${DASH}version" ]; then echo "1.0.0 (stub)"; exit 0; fi\necho "stub claude"; exec sleep 86400\n',
);
chmodSync(join(dir, "bin", "claude"), 0o755);
writeFileSync(
  join(dir, "config.json"),
  JSON.stringify(
    {
      port,
      workspaceRoot: join(dir, "workspaces"),
      updateCheck: false,
      onboardingDone: true,
      sources: { slack: { enabled: true, mode: "token", channels: [] } },
    },
    null,
    2,
  ) + "\n",
  { mode: 0o600 },
);
const warm = boot("ignore");
await waitReady();
warm.kill("SIGTERM");
await new Promise((r) => warm.once("exit", r));
seedLocalRows();
tmuxSession("dsp-APP-118", [
  "Reading src/webhooks/deliver.ts",
  "Editing src/webhooks/retry.ts: sign each retry with the current key",
  "Running npm test webhooks",
  "  42 passing",
]);
tmuxSession("dsp-APP-119", [
  "The ticket names two caps: 3 retries per hour in the summary, 5 in the acceptance list.",
  "Which cap should I ship?",
]);
const server = boot("inherit");
writeFileSync(join(dir, "sandbox.pid"), String(process.pid));
const stop = (signal) => {
  server.kill(signal);
  spawnSync("tmux", ["-L", TMUX_SOCKET, "kill-server"]);
};
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => stop(signal));
server.once("exit", (code) => process.exit(code ?? 0));
