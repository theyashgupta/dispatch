import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Card } from "../../../shared/types.js";
import type { SagaContext } from "./steps.js";

const env = isolateEnv();
process.env.TMUX_TMPDIR = env.root;
fs.writeFileSync(path.join(env.binDir, "tmux"), "#!/bin/sh\nexit 1\n", {
  mode: 0o755,
});
const savedNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = "production";
process.env.DISPATCH_SERVER_ONLY = "secret";
const { store } = await import("../../store/board.store.js");
const { steps, streamTools, relaunchStream, setLaunchAccountOf } =
  await import("./steps.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
const { accountDir, setAccountLabel, upsertAccount } =
  await import("./claude-accounts.js");

after(() => {
  if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedNodeEnv;
  delete process.env.DISPATCH_SERVER_ONLY;
  env.cleanup();
});

setOrchestrationConfig({ linearApiKey: "", claudeArgs: "--model opus" });

const started: {
  cardId: string;
  sessionId: string;
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  first: string;
}[] = [];
const stopped: string[] = [];
streamTools.start = (cardId, sessionId, launch, first) => {
  started.push({ cardId, sessionId, ...launch, first });
  return Promise.resolve();
};
streamTools.stop = (sessionId) => {
  stopped.push(sessionId);
  return Promise.resolve();
};

const STREAM_TAIL = [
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

const step = (name: string) => {
  const found = steps.find((s) => s.name === name);
  assert.ok(found);
  return found;
};

/** Set the default board's runtime and the hooks channel, then make a card and its saga context. */
async function setup(
  runtime: "tmux" | "stream",
  statusChannel: "auto" | "pane",
): Promise<SagaContext> {
  await store.load();
  setHooksRuntime({ capable: true, port: 4711, statusChannel });
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: runtime,
  });
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "stream", "");
  const workspacePath = path.join(env.root, `ws-${card.id}`);
  fs.mkdirSync(workspacePath, { recursive: true });
  started.length = 0;
  stopped.length = 0;
  return {
    card,
    identifier: card.identifier,
    sessionName: card.identifier,
    sessionId: undefined,
    workspacePath,
    extraDirection: "",
    warnings: [],
    tmuxSessionCreated: false,
    restarted: false,
  } as unknown as SagaContext;
}

const activeSession = (cardId: string) => {
  const card = store.getCard(cardId) as Card;
  return card.sessions?.find((s) => s.id === card.activeSessionId);
};

void test("stream start without a model and relaunch with a session choice", async (t) => {
  const saved = process.env;
  t.after(() => {
    process.env = saved;
    setOrchestrationConfig({ linearApiKey: "", claudeArgs: "--model opus" });
  });
  process.env = {
    HOME: env.home,
    PATH: saved.PATH,
    DISPATCH_DIR: env.dispatchDir,
  };
  setOrchestrationConfig({ linearApiKey: "", claudeArgs: "" });
  const ctx = await setup("stream", "auto");
  await step("starting claude").run(ctx);
  assert.ok(ctx.stream);
  const { sessionId, launch } = ctx.stream;
  const bin = path.join(env.binDir, "claude");
  const settings = path.join(env.dispatchDir, "hook-settings-accept.json");
  assert.deepEqual(launch.argv, [
    bin,
    "--settings",
    settings,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
  await store.completeStart(ctx.card.id, undefined, {
    workspacePath: ctx.workspacePath,
    branch: ctx.sessionName,
    tmuxSession: undefined,
  });
  await store.setSessionModelChoice(ctx.card.id, sessionId, {
    model: "claude-sonnet-5-5",
  });
  const chosen = await relaunchStream(ctx.card.id, sessionId, undefined);
  assert.deepEqual(chosen.argv, [
    bin,
    "--model",
    "claude-sonnet-5-5",
    "--settings",
    settings,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
  const resumed = await relaunchStream(ctx.card.id, sessionId, "conv-1");
  assert.deepEqual(resumed.argv, [
    bin,
    "--resume",
    "conv-1",
    "--model",
    "claude-sonnet-5-5",
    "--settings",
    settings,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
  for (const child of [launch, chosen, resumed]) {
    assert.deepEqual(Object.keys(child.env).sort(), [
      "DISPATCH_CARD_ID",
      "DISPATCH_HOOK_PORT",
      "DISPATCH_HOOK_TOKEN",
      "HOME",
      "PATH",
    ]);
  }
});

void test("stream starts and resumes preserve every launch argument", async (t) => {
  const saved = process.env;
  t.after(() => {
    process.env = saved;
  });
  process.env = {
    HOME: env.home,
    PATH: saved.PATH,
    DISPATCH_DIR: env.dispatchDir,
    NODE_ENV: "production",
  };
  const ctx = await setup("stream", "auto");
  await step("starting claude").run(ctx);
  await step("sending kickoff").run(ctx);
  const id = ctx.stream?.sessionId;
  assert.ok(id);
  await store.completeStart(ctx.card.id, undefined, {
    workspacePath: ctx.workspacePath,
    branch: ctx.sessionName,
    tmuxSession: undefined,
  });
  const bin = path.join(env.binDir, "claude");
  const settings = path.join(env.dispatchDir, "hook-settings-accept.json");
  assert.deepEqual(started[0].argv, [
    bin,
    "--settings",
    settings,
    "--model",
    "opus",
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
  const resumed = await relaunchStream(ctx.card.id, id, "conv-1");
  for (const launch of [started[0], resumed]) {
    assert.deepEqual(Object.keys(launch.env).sort(), [
      "DISPATCH_CARD_ID",
      "DISPATCH_HOOK_PORT",
      "DISPATCH_HOOK_TOKEN",
      "HOME",
      "PATH",
    ]);
  }
  assert.deepEqual(resumed.argv, [
    bin,
    "--resume",
    "conv-1",
    "--settings",
    settings,
    "--model",
    "opus",
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
});

void test("a stream board starts claude as a stream-json child with the kickoff as its first message", async () => {
  const ctx = await setup("stream", "auto");
  await step("starting claude").run(ctx);
  await step("sending kickoff").run(ctx);

  const session = activeSession(ctx.card.id);
  assert.equal(session?.runtime, "stream");
  assert.equal(ctx.tmuxSessionCreated, false);
  assert.equal(started.length, 1);
  const [launch] = started;
  assert.equal(launch.sessionId, session?.id);
  assert.equal(launch.cwd, ctx.workspacePath);
  assert.deepEqual(launch.argv.slice(-STREAM_TAIL.length), STREAM_TAIL);
  assert.ok(launch.argv.includes("--settings"), "hooks settings layer");
  assert.ok(!launch.argv.includes("--resume"));
  assert.ok(launch.first.includes(ctx.card.identifier), "kickoff text");
  assert.equal(launch.env.DISPATCH_HOOK_TOKEN, session?.hookToken);
  assert.equal(launch.env.DISPATCH_HOOK_PORT, "4711");
  assert.equal(launch.env.DISPATCH_CARD_ID, ctx.card.id);
  assert.equal(launch.env.PATH, process.env.PATH);
  for (const key of ["NODE_ENV", "DISPATCH_SERVER_ONLY", "DISPATCH_DIR"]) {
    assert.equal(launch.env[key], undefined, `${key} stays in the server`);
  }

  await step("starting claude").undo(ctx);
  assert.deepEqual(stopped, [session?.id]);
  assert.equal(activeSession(ctx.card.id)?.runtime, undefined);
});

void test("the pane status channel and a tmux board both take the tmux launch", async () => {
  for (const [runtime, channel] of [
    ["stream", "pane"],
    ["tmux", "auto"],
  ] as const) {
    const ctx = await setup(runtime, channel);
    const sessionId = await store.mintHookChannel(ctx.card.id, "tok");
    assert.ok(sessionId);
    await store.setSessionRuntime(ctx.card.id, sessionId, "stream");
    await assert.rejects(step("starting claude").run(ctx), /new-session/);
    assert.equal(ctx.stream, undefined);
    assert.equal(
      activeSession(ctx.card.id)?.runtime,
      undefined,
      "a tmux start clears the stream mark of the session",
    );
    assert.equal(started.length, 0);
  }
});

void test("a loop card on a stream board takes the tmux launch", async () => {
  const ctx = await setup("stream", "auto");
  await store.setCardLaunch(ctx.card.id, { direction: "" });
  await assert.rejects(step("starting claude").run(ctx), /new-session/);
  assert.equal(ctx.stream, undefined);
  assert.equal(started.length, 0);
});

void test("a relaunch resumes the conversation on the account the session record names now", async () => {
  const ctx = await setup("stream", "auto");
  await step("starting claude").run(ctx);
  const sessionId = ctx.stream?.sessionId;
  assert.ok(sessionId);
  await store.completeStart(ctx.card.id, undefined, {
    workspacePath: ctx.workspacePath,
    branch: ctx.sessionName,
    tmuxSession: undefined,
  });

  const first = await relaunchStream(ctx.card.id, sessionId, "conv-1");
  assert.deepEqual(first.argv.slice(1, 3), ["--resume", "conv-1"]);
  assert.deepEqual(first.argv.slice(-STREAM_TAIL.length), STREAM_TAIL);
  assert.equal(first.env.CLAUDE_CONFIG_DIR, undefined, "the home login");
  assert.equal(first.cwd, ctx.workspacePath);

  const moved = "55555555-5555-4555-8555-555555555555";
  await upsertAccount({
    id: moved,
    email: "moved@example.com",
    orgId: "org-m",
    orgName: "Org M",
    subscriptionType: "pro",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(moved), { recursive: true, mode: 0o700 });
  await store.setSessionAccount(ctx.card.id, sessionId, moved);
  const second = await relaunchStream(ctx.card.id, sessionId, undefined);
  assert.equal(second.env.CLAUDE_CONFIG_DIR, accountDir(moved));
  assert.deepEqual([first.accountId, second.accountId], ["default", moved]);
  assert.ok(!second.argv.includes("--resume"));
});

void test("a relaunch passes the session's model choice instead of the configured model", async () => {
  const ctx = await setup("stream", "auto");
  await step("starting claude").run(ctx);
  const sessionId = ctx.stream?.sessionId;
  assert.ok(sessionId);
  await store.completeStart(ctx.card.id, undefined, {
    workspacePath: ctx.workspacePath,
    branch: ctx.sessionName,
    tmuxSession: undefined,
  });
  const before = await relaunchStream(ctx.card.id, sessionId, undefined);
  assert.deepEqual(
    before.argv.filter((a) => a === "--model" || a === "opus"),
    ["--model", "opus"],
  );
  await store.setSessionModelChoice(ctx.card.id, sessionId, {
    model: "claude-sonnet-5-5",
  });
  await store.setSessionModelChoice(ctx.card.id, sessionId, { effort: "high" });
  const after = await relaunchStream(ctx.card.id, sessionId, "conv-2");
  assert.ok(!after.argv.includes("opus"));
  assert.deepEqual(after.argv.slice(1, 7), [
    "--resume",
    "conv-2",
    "--model",
    "claude-sonnet-5-5",
    "--effort",
    "high",
  ]);
  assert.equal(after.argv.filter((a) => a === "--model").length, 1);
});

const PINNED = "66666666-6666-4666-8666-666666666666";
await upsertAccount({
  id: PINNED,
  email: "pinned@example.com",
  orgId: "org-p",
  orgName: "Org P",
  subscriptionType: "pro",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});
fs.mkdirSync(accountDir(PINNED), { recursive: true, mode: 0o700 });

/** A start context whose card has an active session on `accountId`, pinned when `pinned` is set. */
async function cardOn(accountId: string, pinned: boolean) {
  const ctx = await setup("stream", "auto");
  await store.completeStart(ctx.card.id, undefined, {
    workspacePath: ctx.workspacePath,
    branch: ctx.sessionName,
    tmuxSession: undefined,
    claudeAccountId: accountId,
    ...(pinned ? { accountPinned: true as const } : {}),
  });
  return ctx;
}

void test("a start with no chosen account keeps the account of a pinned session and never asks the chain", async () => {
  const asked: string[] = [];
  setLaunchAccountOf((id) => {
    asked.push(id);
    return Promise.resolve("default");
  });
  try {
    const pinned = await cardOn(PINNED, true);
    await step("starting claude").run(pinned);
    assert.equal(pinned.claudeAccountId, PINNED);
    assert.equal(pinned.accountPinned, true);
    assert.deepEqual(asked, []);

    const free = await cardOn(PINNED, false);
    await step("starting claude").run(free);
    assert.deepEqual(asked, [PINNED]);
    assert.equal(free.claudeAccountId, "default");
    assert.equal(free.accountPinned, undefined);

    asked.length = 0;
    const removed = await cardOn("77777777-7777-4777-8777-777777777777", true);
    await step("starting claude").run(removed);
    assert.equal(removed.accountPinned, undefined);
    assert.equal(asked.length, 1);
    assert.deepEqual(removed.warnings, [
      "The account of this session is no longer available, so the session started on another account",
    ]);

    const folderless = "88888888-8888-4888-8888-888888888888";
    await upsertAccount({
      id: folderless,
      email: "folderless@example.com",
      orgId: "org-f",
      orgName: "Org F",
      subscriptionType: "pro",
      createdAt: "2026-12-01T00:00:00.000Z",
      lastLoginAt: "2026-12-01T00:00:00.000Z",
    });
    await setAccountLabel(folderless, "Side");
    const refused = await cardOn(folderless, true);
    await step("starting claude").run(refused);
    assert.equal(refused.claudeAccountId, "default");
    assert.equal(refused.accountPinned, undefined);
    assert.deepEqual(refused.warnings, [
      "Side can no longer run. Started on Default.",
    ]);
    assert.doesNotMatch(refused.warnings.join(" "), /@example\.com/);
  } finally {
    setLaunchAccountOf((id) => Promise.resolve(id));
  }
});
