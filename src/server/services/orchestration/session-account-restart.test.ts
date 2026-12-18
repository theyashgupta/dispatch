import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { IDLE_PANE, installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);

const { store } = await import("../../store/board.store.js");
const { upsertAccount, accountDir } = await import("./claude-accounts.js");
const { moveSessionAccount } = await import("./session-account-move.js");
const { moveOrWait } = await import("./supervisor-limit.js");
const { runClaude } = await import("./run-claude.js");
const { typeLaunchLine } = await import("./steps.js");
const { resolveBinaryPath } = await import("../../shared/binary/index.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });

const END_OF_OPTIONS = "-".repeat(2);
const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
await upsertAccount({
  id: ACCOUNT_A,
  email: "a@example.com",
  orgId: "org",
  orgName: "Org",
  subscriptionType: "max",
  createdAt: "2026-10-01T00:00:00.000Z",
  lastLoginAt: "2026-10-01T00:00:00.000Z",
});
fs.mkdirSync(accountDir(ACCOUNT_A), { recursive: true });
const CLAUDE = (await resolveBinaryPath("claude")) ?? "claude";
const workspace = path.join(env.root, "ws");
fs.mkdirSync(workspace);
await store.load();

async function staleSession(title: string, accountId: string, stale: boolean) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: workspace,
    tmuxSession: `dsp-${title}`,
    branch: title,
    claudeAccountId: accountId,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setClaudeSessionId(created.id, undefined, "conv-1");
  if (stale) await store.markAccountStale(created.id, sessionId);
  return { cardId: created.id, sessionId, s: `dsp-${title}` };
}

const staleOf = (cardId: string, sessionId: string) =>
  store.getCard(cardId)?.sessions?.find((x) => x.id === sessionId)
    ?.claudeAccountStale === true;

function calls(): string[][] {
  const log = path.join(fake.state, "calls.log");
  if (!fs.existsSync(log)) return [];
  return fs
    .readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith("display-message"))
    .map((l) => l.split("\t"));
}

function restartCalls(s: string, envCalls: string[][]) {
  return [
    ["has-session", "-t", `=${s}`],
    ["show-environment", "-t", `=${s}`, "DISPATCH_SHELL_SESSION"],
    ["capture-pane", "-p", "-t", `=${s}:`],
    ["capture-pane", "-p", "-t", `=${s}:`],
    ["send-keys", "-l", "-t", `=${s}:`, END_OF_OPTIONS, "/exit"],
    ["capture-pane", "-p", "-t", `=${s}:`],
    ["send-keys", "-t", `=${s}:`, "Enter"],
    ...envCalls,
    ["send-keys", "-t", `=${s}:`, "C-u", "C-l"],
    ["capture-pane", "-p", "-t", `=${s}:`],
    [
      "send-keys",
      "-l",
      "-t",
      `=${s}:`,
      END_OF_OPTIONS,
      `'${CLAUDE}' '--resume' 'conv-1' '--dangerously-skip-permissions'`,
    ],
    ["send-keys", "-t", `=${s}:`, "Enter"],
    ["capture-pane", "-p", "-t", `=${s}:`],
    ["capture-pane", "-p", "-t", `=${s}:`],
  ];
}

void test.beforeEach(() => {
  fake.reset();
});

void test("a stale Default session moved to Default is the restart: full sequence, same conversation, flag cleared", async () => {
  const { cardId, sessionId, s } = await staleSession(
    "r-default",
    "default",
    true,
  );
  assert.equal(await moveSessionAccount(cardId, "default"), "moved");
  assert.deepEqual(
    calls(),
    restartCalls(s, [
      ["set-environment", "-u", "-t", `=${s}`, "CLAUDE_CONFIG_DIR"],
      ["send-keys", "-t", `=${s}:`, "C-u"],
      [
        "send-keys",
        "-l",
        "-t",
        `=${s}:`,
        END_OF_OPTIONS,
        "unset CLAUDE_CONFIG_DIR",
      ],
      ["send-keys", "-t", `=${s}:`, "Enter"],
    ]),
  );
  assert.equal(staleOf(cardId, sessionId), false);
});

void test("a non-stale session moved to its own account still returns same", async () => {
  const { cardId, s } = await staleSession("r-same", "default", false);
  assert.equal(await moveSessionAccount(cardId, "default"), "same");
  assert.deepEqual(calls(), [
    ["has-session", "-t", `=${s}`],
    ["show-environment", "-t", `=${s}`, "DISPATCH_SHELL_SESSION"],
  ]);
});

void test("a move to another account clears the stale flag", async () => {
  const { cardId, sessionId } = await staleSession("r-other", "default", true);
  assert.equal(staleOf(cardId, sessionId), true);
  assert.equal(await moveSessionAccount(cardId, ACCOUNT_A), "moved");
  assert.equal(staleOf(cardId, sessionId), false);
});

void test("a refused restart keeps the flag", async () => {
  const { cardId, sessionId } = await staleSession("r-busy", "default", true);
  fake.reset({ pane: "* Working... (esc to interrupt)\n? for shortcuts" });
  assert.equal(await moveSessionAccount(cardId, "default"), "busy");
  assert.equal(staleOf(cardId, sessionId), true);
});

void test("Run Claude after a failed resume does not mark the good conversation missing", async () => {
  const { cardId, s } = await staleSession("r-stale-missing", "default", false);
  fake.reset({
    "at-prompt": "",
    launched: IDLE_PANE,
    [`pane.${s}`]: "No conversation found with session ID: old\n$ ",
  });
  assert.equal(await runClaude(cardId), "launched");
  await waitFor(
    () =>
      Promise.resolve(
        calls().filter((c) => c[0] === "capture-pane").length >= 3,
      ),
    5000,
    "the readiness poll",
  );
  await new Promise((r) => setTimeout(r, 200));
  const all = calls();
  const clearAt = all.findIndex((c) => c.includes("C-l"));
  const launchAt = all.findIndex((c) => c.at(-1)?.includes("'--resume'"));
  assert.ok(all.slice(clearAt, launchAt).some((c) => c[0] === "capture-pane"));
  const node = store
    .getCard(cardId)
    ?.sessions?.flatMap((x) => x.claudeSessions ?? [])
    .find((n) => n.id === "conv-1");
  assert.equal(node?.missingAt, undefined);
  assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-1");
});

void test("typeLaunchLine types the line after about 3 s when the pane never clears", async () => {
  const { s } = await staleSession("r-never-clears", "default", false);
  fake.reset({
    "no-clear": "",
    [`pane.${s}`]: "No conversation found with session ID: old\n",
  });
  const started = Date.now();
  await typeLaunchLine(s, ["claude"]);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 2_900 && elapsed < 6_000, String(elapsed));
  const typed = calls().filter((c) => c[1] === "-l");
  assert.equal(typed.length, 1);
});

void test("a limit move of a stale Default session lands on the added account with no stale flag", async () => {
  const { cardId, sessionId } = await staleSession("r-limit", "default", true);
  await store.setPendingAccount(cardId, sessionId, ACCOUNT_A);
  const card = store.getCard(cardId)!;
  const session = card.sessions!.find((x) => x.id === sessionId)!;
  const bucket = (percent: number) => [
    { kind: "weekly_all", percent, resetsAt: null },
  ];
  await moveOrWait(
    card,
    session,
    "You've hit your weekly limit · resets Oct 7 at 8:30am (Asia/Calcutta)",
    {
      now: Date.now,
      schedule: () => undefined,
      usageResetAt: () => null,
      cursorWaitMs: 0,
      candidates: () =>
        Promise.resolve([
          {
            id: "default",
            state: "limited",
            limitedUntil: null,
            buckets: bucket(100),
          },
          {
            id: ACCOUNT_A,
            state: "available",
            limitedUntil: null,
            buckets: bucket(13),
          },
        ]),
      send: () => Promise.resolve("confirmed"),
    },
  );
  const live = store
    .getCard(cardId)!
    .sessions!.find((x) => x.id === sessionId)!;
  assert.equal(live.claudeAccountId, ACCOUNT_A);
  assert.notEqual(live.claudeAccountStale, true);
  assert.equal(live.pendingClaudeAccountId, undefined);
  const event = store
    .listOrchestrationEvents(DEFAULT_BOARD_KEY, 0, 500)
    .find(
      (e) =>
        e.cardId === cardId &&
        e.kind === "supervisor_action" &&
        e.data.action === "limit_move",
    );
  assert.equal(event?.data.from, "default");
  assert.equal(event?.data.to, ACCOUNT_A);
  assert.equal(event?.data.result, "moved");
});

const confirmation = [
  "Copy this session to team@example.com (Org)?",
  "Continue",
  "❯ Go Back",
  "enter to confirm · esc to cancel",
].join("\n");

void test("a refused restart does not retry the same launch and a later ready restart clears the failure", async () => {
  const { cardId, sessionId } = await staleSession(
    "restart-refused",
    "default",
    true,
  );
  fake.reset({ "at-prompt": "", "launch-once": confirmation });
  assert.equal(await moveSessionAccount(cardId, "default"), "not-started");
  assert.equal(
    calls().filter((c) => c.at(-1)?.includes("'--resume'")).length,
    1,
  );
  assert.equal(staleOf(cardId, sessionId), true);
  assert.match(
    store.getCard(cardId)?.statusReason ?? "",
    /Did not restart on Default/,
  );
  assert.equal(await moveSessionAccount(cardId, "default"), "moved");
  assert.equal(staleOf(cardId, sessionId), false);
  assert.equal(store.getCard(cardId)?.statusReason, undefined);
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("a successful retry clears the previous move hold and reason", async () => {
  const { cardId, sessionId } = await staleSession(
    "retry-move",
    "default",
    false,
  );
  fake.reset({ "at-prompt": "", "launch-once": confirmation });
  assert.equal(await moveSessionAccount(cardId, ACCOUNT_A), "not-started");
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.equal(await moveSessionAccount(cardId, ACCOUNT_A), "moved");
  const card = store.getCard(cardId)!;
  assert.equal(card.column, "in_progress");
  assert.equal(card.statusReason, undefined);
  assert.equal(
    card.sessions?.find((s) => s.id === sessionId)?.stateReason,
    undefined,
  );
  assert.equal(card.claudeSessionId, "conv-1");
});

void test("a move without a conversation explains that the old shell needs a new start", async () => {
  const { cardId, sessionId } = await staleSession("no-id", "default", false);
  await store.markClaudeSessionMissing(cardId, sessionId, "conv-1");
  fake.reset({ "at-prompt": "", "launch-once": confirmation });
  assert.equal(await moveSessionAccount(cardId, ACCOUNT_A), "not-started");
  const reason = store.getCard(cardId)?.statusReason ?? "";
  assert.match(reason, /Still on Default/);
  assert.match(reason, /no conversation id/i);
  assert.match(reason, /start a new conversation/i);
  assert.equal(
    calls().filter((c) =>
      c.at(-1)?.includes("'--dangerously-skip-permissions'"),
    ).length,
    1,
  );
});

void test("an unchanged dialog receives only one Escape", async () => {
  const { cardId } = await staleSession("slow-dialog", "default", false);
  fake.reset({
    "at-prompt": "",
    "launch-once": confirmation,
    "after-escape": confirmation,
  });
  assert.equal(await moveSessionAccount(cardId, ACCOUNT_A), "not-started");
  assert.equal(calls().filter((c) => c.at(-1) === "Escape").length, 1);
});

void test("Run Claude restores the recorded account when the shell still points elsewhere", async () => {
  const { cardId } = await staleSession("wrong-shell", ACCOUNT_A, false);
  fake.reset({ "at-prompt": "", sticky: "" });
  assert.equal(await runClaude(cardId), "launched");
  await waitFor(
    () =>
      Promise.resolve(
        calls().filter((c) => c[0] === "capture-pane").length >= 2,
      ),
    5000,
    "readiness",
  );
  const log = calls();
  const launch = log.findIndex((c) => c.at(-1)?.includes("'--resume'"));
  const before = log.slice(0, launch);
  assert.ok(
    before.some(
      (c) => c[0] === "set-environment" && c.at(-1) === accountDir(ACCOUNT_A),
    ),
  );
  assert.ok(
    before.some(
      (c) => c.at(-1) === `export CLAUDE_CONFIG_DIR='${accountDir(ACCOUNT_A)}'`,
    ),
  );
});

void test("the limit supervisor records a refused launch without sending Continue or reporting a move", async () => {
  const { cardId, sessionId } = await staleSession(
    "limit-refused",
    "default",
    false,
  );
  const card = store.getCard(cardId)!;
  const session = card.sessions!.find((s) => s.id === sessionId)!;
  fake.reset({ "at-prompt": "", "launch-once": confirmation });
  let sent = false;
  await moveOrWait(card, session, "Weekly limit reached", {
    now: Date.now,
    schedule: () => undefined,
    usageResetAt: () => null,
    cursorWaitMs: 0,
    candidates: () =>
      Promise.resolve([
        {
          id: ACCOUNT_A,
          state: "available",
          limitedUntil: null,
          buckets: [{ kind: "weekly_all", percent: 13, resetsAt: null }],
        },
      ]),
    send: () => {
      sent = true;
      return Promise.resolve("confirmed");
    },
  });
  const event = store
    .listOrchestrationEvents(DEFAULT_BOARD_KEY, 0, 500)
    .find((e) => e.cardId === cardId && e.data.action === "limit_move");
  assert.equal(event?.data.result, "not-started");
  assert.equal(sent, false);
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.match(store.getCard(cardId)?.statusReason ?? "", /Still on Default/);
});
