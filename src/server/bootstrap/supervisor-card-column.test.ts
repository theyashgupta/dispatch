import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";
import { installFakeTmux } from "../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";
import type { BoardKey, BoardPolicy } from "../../shared/types.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../store/board.store.js");
const { supervisePane } =
  await import("../services/orchestration/supervisor-registry.js");
const { actionTools } =
  await import("../services/orchestration/supervisor-actions.js");
const { answerLimit } =
  await import("../services/orchestration/supervisor-limit.js");
const { SEND_TIMING } =
  await import("../services/orchestration/supervisor-send.js");
const { markNeedsInput } =
  await import("../services/orchestration/supervisor-record.js");
const { resumeLostAtBoot } =
  await import("../services/orchestration/supervisor-boot.js");
const { applyHookEvent } =
  await import("../services/orchestration/hook-events.js");
const { paneAtPrompt } = await import("../shared/tmux/index.js");
const { recordMemory } = await import("../test-support/memory-fixtures.js");
const { assertRule, columnOf } =
  await import("../test-support/in-progress-rule.js");
const { reconcileSessions } = await import("./reconcile.js");
await store.load();

const MINUTE = 60_000;
const FOOTER = "  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";
const SHELL = "user@host project %\n";
const READY = `⏺ The edit is in place.\n❯ \n${FOOTER}`;
const WORKING = `⏺ Reading the next file.\n✻ Working… (6s · esc to interrupt)\n❯ \n${FOOTER}`;
const API_ERROR = `⏺ API Error: the service is overloaded.\n❯ \n${FOOTER}`;
const LIMIT_MENU =
  "❯ /rate-limit-options\n  What do you want to do?\n  ❯ 1. Stop and wait for limit to reset\n    2. Switch to usage credits\n  Enter to confirm · Esc to cancel\n";
const deleteMenu = (cursor: "Yes" | "No") =>
  [
    "❯ ",
    " Dangerous rm operation on possibly-empty variable path: rm -rf $OUT/*",
    " Do you want to proceed?",
    ` ${cursor === "Yes" ? "❯" : " "} 1. Yes`,
    ` ${cursor === "No" ? "❯" : " "} 2. No`,
    " Esc to cancel · Tab to amend",
    "",
  ].join("\n");

const realTools = { ...actionTools };
const realTiming = { ...SEND_TIMING };
const boards: BoardKey[] = [];

beforeEach(() => {
  fake.reset();
  recordMemory(8192, 0);
});

afterEach(async () => {
  Object.assign(actionTools, realTools);
  Object.assign(SEND_TIMING, realTiming);
  for (const key of boards.splice(0))
    await store.setBoardPolicy(key, {
      ...store.getBoard(key)!.policy,
      supervisor: "off",
    });
});

after(() => env.cleanup());

let made = 0;

/** A new board with the supervisor on, so the boot sweep of one test sees only its own cards. */
async function supervisedBoard(
  policy: Partial<BoardPolicy> = {},
): Promise<BoardKey> {
  const key = parseBoardKey(`SC${++made}`)!;
  const created = await store.createBoard({
    key,
    name: key,
    workspaceRoot: env.root,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.ok(created.ok);
  await store.setBoardPolicy(key, {
    ...created.board.policy,
    ...policy,
    supervisor: "on",
  });
  boards.push(key);
  return key;
}

/** An In progress card with one live tmux session on a board. */
async function liveCard(board: BoardKey, title: string) {
  const workspacePath = path.join(env.root, title);
  fs.mkdirSync(workspacePath);
  const { id: cardId } = await store.createLocalCard(board, title, "");
  const tmuxSession = `dsp-${title}`;
  await store.completeStart(cardId, undefined, {
    workspacePath,
    tmuxSession,
    branch: title,
  });
  const card = () => store.getCard(cardId)!;
  const sessionId = card().activeSessionId!;
  const session = () => card().sessions!.find((s) => s.id === sessionId)!;
  assert.equal(columnOf(cardId), "in_progress", "setup");
  assert.equal(session().tmuxSession, tmuxSession, "setup");
  return {
    cardId,
    sessionId,
    tmuxSession,
    card,
    session,
    show: (pane: string) =>
      fs.writeFileSync(path.join(fake.state, `pane.${tmuxSession}`), pane),
    sample: (pane: string, now?: number) =>
      supervisePane({ cardId, sessionId, tmuxSession, pane }, now),
    actions: (action: string) =>
      store
        .listOrchestrationEvents(board, 0, 500)
        .filter((e) => e.cardId === cardId && e.data.action === action),
  };
}

type Live = Awaited<ReturnType<typeof liveCard>>;

const offBoard = (): BoardKey => {
  assert.equal(
    store.getBoard(DEFAULT_BOARD_KEY)?.policy.supervisor,
    "off",
    "setup",
  );
  return DEFAULT_BOARD_KEY;
};

/** Replace the send of the supervisor with one that answers `result`, and return the sent lines. */
function fakeSend(result: "confirmed" | "unconfirmed"): string[] {
  const sent: string[] = [];
  actionTools.send = (_card, _session, text) => {
    sent.push(text);
    return Promise.resolve(result);
  };
  return sent;
}

/** Show a dangerous delete prompt twice, because a dialog counts only in two equal captures. */
async function showDelete(c: Live): Promise<void> {
  c.show(deleteMenu("Yes"));
  await c.sample(deleteMenu("Yes"));
  await c.sample(deleteMenu("Yes"));
}

void test("a dangerous delete that the supervisor declines keeps the working card in In progress", async () => {
  const c = await liveCard(await supervisedBoard(), "delete-declined");
  fs.writeFileSync(
    path.join(fake.state, `next.${c.tmuxSession}.1`),
    deleteMenu("No"),
  );
  await showDelete(c);
  assert.equal(c.actions("answer_prompt")[0]?.data.result, "declined");
  await c.sample(WORKING);
  assert.equal(c.session().state, "working");
  assertRule(c.cardId, true);
});

void test(
  "a dangerous delete that the supervisor cannot decline takes the card out of In progress",
  { todo: "a failed decline is only recorded" },
  async () => {
    const c = await liveCard(await supervisedBoard(), "delete-stuck");
    await showDelete(c);
    assert.equal(
      c.actions("answer_prompt")[0]?.data.result,
      "cursor_not_on_decline_row",
    );
    assert.equal(c.session().state, "permission_prompt");
    assertRule(c.cardId, false);
  },
);

void test(
  "a dangerous delete prompt with the supervisor off takes the card out of In progress",
  { todo: "nothing reads the prompt while the supervisor is off" },
  async () => {
    const c = await liveCard(offBoard(), "delete-off");
    await showDelete(c);
    assertRule(c.cardId, false);
  },
);

void test("a claude that exits and that the supervisor relaunches keeps the card in In progress", async () => {
  const c = await liveCard(await supervisedBoard(), "exit-relaunched");
  const sent = fakeSend("confirmed");
  const atPrompt = path.join(fake.state, "at-prompt");
  fs.writeFileSync(atPrompt, "");
  actionTools.relaunch = () => {
    fs.rmSync(atPrompt);
    return Promise.resolve("launched");
  };
  await c.sample(SHELL);
  assert.equal(sent.length, 1);
  assert.equal(c.actions("resume")[0]?.data.result, "confirmed");
  assertRule(c.cardId, true);
});

void test("a claude that exits and that the supervisor cannot relaunch leaves In progress", async () => {
  const c = await liveCard(await supervisedBoard(), "exit-failed");
  fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
  actionTools.relaunch = () => Promise.resolve("account");
  await c.sample(SHELL);
  assert.equal(c.session().stateReason, "resume_failed");
  assertRule(c.cardId, false);
});

void test(
  "a claude that exits with the supervisor off takes the card out of In progress",
  { todo: "nothing reads the shell prompt while the supervisor is off" },
  async () => {
    const c = await liveCard(offBoard(), "exit-off");
    fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
    assert.equal(await paneAtPrompt(`=${c.tmuxSession}:`), true, "setup");
    for (const minute of [0, 1, 2, 3]) await c.sample(SHELL, minute * MINUTE);
    assertRule(c.cardId, false);
  },
);

void test("an API error that the supervisor continues keeps the working card in In progress", async () => {
  const c = await liveCard(await supervisedBoard(), "continue-confirmed");
  const sent = fakeSend("confirmed");
  c.show(API_ERROR);
  await c.sample(API_ERROR, 0);
  assert.equal(sent.length, 1);
  await c.sample(WORKING, MINUTE);
  assert.equal(c.session().state, "working");
  assertRule(c.cardId, true);
});

void test(
  "a continue that the transcript never shows takes the card out of In progress",
  {
    todo: "an unconfirmed continue plans nothing more while the state is equal",
  },
  async () => {
    const c = await liveCard(await supervisedBoard(), "continue-lost");
    const sent = fakeSend("unconfirmed");
    c.show(API_ERROR);
    for (const minute of [0, 1, 2, 3, 4, 5])
      await c.sample(API_ERROR, minute * MINUTE);
    assert.equal(sent.length, 1);
    assert.equal(c.actions("continue")[0]?.data.result, "unconfirmed");
    assert.equal(c.session().state, "api_error");
    assertRule(c.cardId, false);
  },
);

/** Answer the limit menu of a card under a usage limit policy and keep the reset timer it arms. */
async function answeredLimit(usageLimit: "wait" | "stop", title: string) {
  const c = await liveCard(await supervisedBoard({ usageLimit }), title);
  c.show(LIMIT_MENU);
  const timers: (() => void)[] = [];
  await answerLimit(c.card(), c.session(), {
    now: () => 0,
    schedule: (run) => timers.push(run),
    usageResetAt: () => null,
    cursorWaitMs: 0,
    candidates: () => Promise.resolve([]),
  });
  assert.equal(c.actions("limit_answer")[0]?.data.result, "answered");
  return { c, timers };
}

void test("a usage limit with an armed continue keeps the card in In progress", async () => {
  const { c, timers } = await answeredLimit("wait", "limit-wait");
  assert.equal(timers.length, 1);
  assertRule(c.cardId, true);
});

void test("a usage limit under the stop policy takes the card out of In progress", async () => {
  const { c, timers } = await answeredLimit("stop", "limit-stop");
  assert.equal(timers.length, 0);
  assertRule(c.cardId, false);
});

void test(
  "a continue after the limit reset that is not confirmed takes the card out of In progress",
  { todo: "the unconfirmed continue after a reset is only recorded" },
  async () => {
    const { c, timers } = await answeredLimit("wait", "limit-lost");
    Object.assign(SEND_TIMING, {
      readyMs: 0,
      settleMs: 0,
      confirmMs: 0,
      pollMs: 0,
    });
    c.show(READY);
    timers[0]();
    await waitFor(
      () => Promise.resolve(c.actions("continue").length === 1),
      5_000,
      "the continue result",
    );
    assert.equal(c.actions("continue")[0].data.result, "unconfirmed");
    assert.equal(c.actions("send")[0]?.data.reason, "not in transcript");
    assertRule(c.cardId, false);
  },
);

/** Lose the tmux session of a card while the server is down, then run the two boot steps. */
async function bootAfterTmuxLoss(c: Live): Promise<string[]> {
  const lines: string[] = [];
  await reconcileSessions();
  assert.equal(c.card().sessionLost, true, "setup");
  assert.equal(columnOf(c.cardId), "in_progress", "setup");
  await resumeLostAtBoot({
    sample: () => Promise.resolve(),
    log: (line) => lines.push(line),
  });
  return lines;
}

void test("a lost card that the boot sweep resumes with a prompt stays in In progress", async () => {
  const c = await liveCard(await supervisedBoard(), "boot-resumed");
  const sent = fakeSend("confirmed");
  actionTools.resume = (cardId) =>
    store.resumeSession(cardId, { session: c.tmuxSession }, c.sessionId);
  const lines = await bootAfterTmuxLoss(c);
  assert.match(lines[0] ?? "", /: resumed$/);
  assert.equal(sent.length, 1);
  assertRule(c.cardId, true);
});

void test(
  "a card that lost tmux while the server was down leaves In progress with the supervisor off",
  { todo: "the boot sweep passes no card of a supervisor off board" },
  async () => {
    const c = await liveCard(offBoard(), "boot-off");
    assert.deepEqual(await bootAfterTmuxLoss(c), []);
    assertRule(c.cardId, false);
  },
);

for (const [name, skipped, policy, prepare] of [
  [
    "a budget hold that a user reply moved back",
    /skipped: held \(budget\)$/,
    {},
    async (c: Live) => {
      await markNeedsInput(c.card(), c.session(), "budget", "budget reached");
      assert.equal(columnOf(c.cardId), "needs_input", "setup");
      await applyHookEvent(c.cardId, c.sessionId, {
        hook_event_name: "UserPromptSubmit",
      });
    },
  ],
  [
    "low memory",
    /skipped: memory-low/,
    {},
    () => {
      recordMemory(100, 0);
      return Promise.resolve();
    },
  ],
  [
    "the loop cap",
    /skipped: cap/,
    { concurrencyCap: 0 },
    (c: Live) =>
      store.setCardLaunch(c.cardId, {
        playbook: "Write code directly",
        direction: "",
      }),
  ],
] as const) {
  void test(
    `a lost card that the boot sweep skips for ${name} leaves In progress`,
    { todo: "a skipped boot resume keeps the column" },
    async () => {
      const c = await liveCard(
        await supervisedBoard(policy),
        `boot-${name.replaceAll(" ", "-")}`,
      );
      await prepare(c);
      const lines = await bootAfterTmuxLoss(c);
      assert.equal(lines.length, 1);
      assert.match(lines[0], skipped);
      assertRule(c.cardId, false);
    },
  );
}
