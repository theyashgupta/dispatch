import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateTmuxEnv, waitFor } from "../test-support/fixtures.js";

const env = await isolateTmuxEnv();
const argvFile = path.join(env.root, "argv.jsonl");
process.env.FAKE_CLAUDE_ARGV_FILE = argvFile;
const scenarioDir = path.join(env.root, "scenarios");
fs.mkdirSync(scenarioDir, { recursive: true });
process.env.FAKE_CLAUDE_SCENARIO_DIR = scenarioDir;
const { writeFakeClaudeTui } =
  await import("../test-support/fake-claude-tui.js");
writeFakeClaudeTui(env.binDir);
const { store } = await import("../store/board.store.js");
const { killTtyd } = await import("../adapters/ttyd.js");
const { setHooksRuntime } = await import("../shared/config/index.js");
const { sendLiteral } = await import("../shared/tmux/index.js");
const { accountDir, upsertAccount } =
  await import("../services/orchestration/claude-accounts.js");
const { moveOrQueue, sweepPendingMoves } =
  await import("../services/orchestration/session-account-apply.js");
const { moveSessionAccount } =
  await import("../services/orchestration/session-account-move.js");
const { watchdogTwice } = await import("../test-support/in-progress-rule.js");
const { readJsonl, setupSupervisedBoard, startSupervised, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await setupSupervisedBoard();

after(async () => {
  await stopSupervisedTmux();
  env.cleanup();
});

const TEAM = "13131313-1313-4131-8131-131313131313";
await upsertAccount({
  id: TEAM,
  email: "team@example.com",
  orgId: "org-t",
  orgName: "Org T",
  subscriptionType: "max",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});
fs.mkdirSync(accountDir(TEAM), { recursive: true, mode: 0o700 });
const CONV = "00000000-0000-4000-8000-00000000b0e1";
const REAL_TMUX = { skip: !env.canRunRealTmux, timeout: 120_000 };

/** Start a stub session in a shell pane whose footer names the account it runs on. */
async function startOnDefault(
  title: string,
  extra: Record<string, unknown>,
  onTeam: Record<string, unknown> = {},
) {
  const scenario = {
    exitOnExit: true,
    realBox: true,
    statusRows: ["  ? for shortcuts"],
    ...extra,
    byConfigDir: {
      [path.basename(accountDir(TEAM))]: {
        statusRows: ["  ? for shortcuts · on-team"],
        ...onTeam,
      },
    },
  };
  const s = await startSupervised({
    tmpRoot: env.root,
    title,
    shell: true,
    scenario,
  });
  fs.writeFileSync(
    path.join(scenarioDir, `${s.card().id}.json`),
    JSON.stringify({
      ...scenario,
      transcriptPath: s.transcript,
      keyLogPath: path.join(s.root, "keys.jsonl"),
    }),
  );
  await store.setClaudeSessionId(s.card().id, s.session().id, CONV);
  return s;
}

/** The argv of each stub launch that resumed a conversation. */
function resumes(): string[][] {
  return (readJsonl(argvFile) as unknown as string[][]).filter((argv) =>
    argv.includes("--resume"),
  );
}

void test(
  "a move whose first Enter after /exit is lost still exits, resumes the same conversation on the new account and leaves no /exit in the composer",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-enter", { dropEnters: 1 });
    const before = resumes().length;
    try {
      const outcome = await moveOrQueue(s.card().id, TEAM);
      assert.ok(!(await s.pane()).includes("/exit"), await s.pane());
      assert.equal(outcome, "moved");
      await waitFor(
        async () => (await s.pane()).includes("on-team"),
        20_000,
        "the stub runs on the team account",
      );
      const launched = resumes().slice(before);
      assert.equal(launched.length, 1, JSON.stringify(launched));
      assert.equal(launched[0][launched[0].indexOf("--resume") + 1], CONV);
    } finally {
      killTtyd(s.name);
    }
  },
);

void test(
  "a move with unsent text in the composer sends nothing, keeps the text and the running Claude, and answers draft",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-draft", {});
    const before = resumes().length;
    try {
      await sendLiteral(`=${s.name}:`, "half typed");
      await waitFor(
        async () => (await s.pane()).includes("half typed"),
        5_000,
        "the draft shows in the composer",
      );
      const outcome = await moveOrQueue(s.card().id, TEAM);
      assert.deepEqual(
        s.userTexts().filter((t) => t.includes("/exit")),
        [],
        "no message with /exit reached Claude",
      );
      const pane = await s.pane();
      assert.match(pane, /❯ half typed\s*$/m);
      assert.ok(!pane.includes("on-team"), pane);
      assert.equal(resumes().length, before);
      assert.equal(outcome, "draft");
      assert.equal(s.session().pendingClaudeAccountId ?? null, null);
    } finally {
      killTtyd(s.name);
    }
  },
);

void test(
  "a Claude that exits 20 s after /exit on a slow machine still moves to the new account on the same conversation",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-slow-exit", { exitDelayMs: 20_000 });
    try {
      assert.equal(await moveOrQueue(s.card().id, TEAM), "moved");
      await waitFor(
        async () => (await s.pane()).includes("on-team"),
        20_000,
        "the stub runs on the team account",
      );
      const last = resumes().at(-1)!;
      assert.equal(last[last.indexOf("--resume") + 1], CONV);
    } finally {
      killTtyd(s.name);
    }
  },
);

void test(
  "a move refused by the background work menu closes the menu, stays queued, and the 30 s sweep does not type /exit again",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-background", { exitMenu: true });
    try {
      assert.equal(await moveOrQueue(s.card().id, TEAM), "queued");
      const pane = await s.pane();
      assert.ok(!pane.includes("Background work is running"), pane);
      assert.ok(!pane.includes("/exit"), pane);
      await sweepPendingMoves();
      const escapes = s.keys().filter((k) => k.key === "esc");
      assert.equal(escapes.length, 1, JSON.stringify(s.keys()));
      assert.equal(s.session().pendingClaudeAccountId, TEAM);
    } finally {
      killTtyd(s.name);
    }
  },
);

async function assertRecovered(
  s: Awaited<ReturnType<typeof startOnDefault>>,
  copy?: boolean,
): Promise<void> {
  const before = resumes().length;
  const cardId = s.card().id;
  const sessionId = s.session().id;
  const outcome =
    copy === undefined
      ? await moveOrQueue(cardId, TEAM)
      : await moveSessionAccount(
          cardId,
          TEAM,
          sessionId,
          "session action",
          {},
          copy,
        );
  assert.equal(outcome, "not-started");
  assert.equal(s.session().claudeAccountId ?? "default", "default");
  assert.equal(s.session().state, "needs_input");
  assert.equal(s.session().stateReason, "resume_failed");
  assert.equal(s.card().claudeSessionId, CONV);
  assert.match(await s.pane(), /\? for shortcuts\s*$/);
  const launched = resumes().slice(before);
  assert.equal(launched.length, 2);
  for (const argv of launched)
    assert.equal(argv[argv.indexOf("--resume") + 1], CONV);
  const moves = store
    .listEvents(s.card().boardKey, cardId, 50)
    .filter((e) => String(e.type) === "account_moved");
  assert.deepEqual(moves, []);
  const text = s.card().statusReason;
  assert.match(text ?? "", /^resume: Did not move to .+Still on Default\.$/);
  await watchdogTwice({ cardId, sessionId }, { status: "idle" });
  assert.equal(s.card().column, "needs_input");
  assert.equal(s.card().statusReason, text);
}

void test(
  "with copying off the move only escapes the account dialog",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault(
      "owner-off",
      {},
      { ownerDialog: {}, exitDelayMs: 1800 },
    );
    try {
      await assertRecovered(s, false);
      assert.equal(s.session().terminalMove?.phase, "available");
      assert.deepEqual(
        s.keys().map((k) => k.key),
        ["esc"],
      );
    } finally {
      killTtyd(s.name);
    }
  },
);

void test(
  "a move to an account that shows its login screen goes back to the old account in Needs input, and automatically resumes the same conversation",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-login", {}, { loginScreen: true });
    try {
      await assertRecovered(s);
    } finally {
      killTtyd(s.name);
    }
  },
);

void test(
  "a move whose resume the new account refuses keeps the conversation id, goes back in Needs input, and automatically resumes it",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault("stuck-resume", {}, { resumeMissing: true });
    try {
      await assertRecovered(s);
    } finally {
      killTtyd(s.name);
    }
  },
);

/** Move a stub session whose resume shows the dialog of another account and check the copy row got the one Enter. */
async function assertCopied(
  title: string,
  ownerDialog: Record<string, unknown>,
): Promise<void> {
  const s = await startOnDefault(title, {}, { ownerDialog });
  try {
    await assertRecovered(s, true);
    const pane = await s.pane();
    assert.ok(!pane.includes("belongs to another account"), pane);
    assert.ok(!pane.includes("on-team"), pane);
    const enters = s.keys().filter((k) => k.key === "enter");
    assert.equal(enters.length, 1, JSON.stringify(s.keys()));
    assert.match(String(enters[0].row), /^Copy to /);
    assert.deepEqual(
      s.keys().map((k) => k.key),
      [
        ...(ownerDialog.cursor === 3 ? ["up"] : ["down", "down"]),
        "enter",
        "esc",
        "esc",
      ],
    );
    assert.deepEqual(
      s
        .keys()
        .slice(-2)
        .map((k) => k.row),
      ["Go Back", "Exit Claude Code"],
    );
  } finally {
    killTtyd(s.name);
  }
}

void test(
  "a move whose resume shows the session of another account dialog selects copy and backs out of the confirmation without sharing history",
  REAL_TMUX,
  () => assertCopied("stuck-owner", {}),
);

void test(
  "a dialog whose pointer starts below the copy row gets Up, never Enter on the row that changes a setting",
  REAL_TMUX,
  () => assertCopied("stuck-owner-below", { cursor: 3 }),
);

void test(
  "a dialog that is not exactly the known one gets no row choice, and the move goes back to the old account in Needs input",
  REAL_TMUX,
  async () => {
    const s = await startOnDefault(
      "stuck-owner-variant",
      {},
      { ownerDialog: { extraRow: "Sign out" } },
    );
    try {
      await assertRecovered(s);
      const chosen = s
        .keys()
        .filter((k) => ["enter", "up", "down"].includes(String(k.key)));
      assert.deepEqual(chosen, [], JSON.stringify(s.keys()));
    } finally {
      killTtyd(s.name);
    }
  },
);
