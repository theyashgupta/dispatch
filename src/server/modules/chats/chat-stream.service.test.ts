import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  chatCapRefusal,
  CHAT_RESUME_LOST_NOTICE,
} from "../../../shared/chats.js";
import { TURN_LOST_NOTICE } from "../../../shared/stream-session.js";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../shared/board-key.js";
import { DEFAULT_CLAUDE_ARGS, type Board } from "../../../shared/types.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import type { ChatRow } from "./data/index.js";

const env = isolateEnv();
const { fakeBoardRepository, fakeChatTable } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
const { setOrchestrationConfig, vaultSettingsJson } =
  await import("../../shared/config/index.js");
const { projectsDirOf, UnknownProviderError } =
  await import("../providers/index.js");
const stream = await import("../../services/orchestration/stream-session.js");
const accounts =
  await import("../../services/orchestration/claude-accounts.js");
const svc = await import("./chat-stream.service.js");
const { recordMemory } = await import("../../test-support/memory-fixtures.js");

const table = fakeChatTable();
let storedBoard: Board | undefined;
const boardReads: string[] = [];
const accountEvents: {
  type: string;
  reason: string;
  cardId?: string | null;
}[] = [];
setBoardRepository(
  fakeBoardRepository(
    Object.assign(table, {
      getBoard: (key: string) => {
        boardReads.push(key);
        return storedBoard;
      },
      recordAccountEvent: (
        type: string,
        reason: string,
        cardId?: string | null,
      ) => {
        accountEvents.push({ type, reason, cardId });
        return Promise.resolve();
      },
    }),
  ),
);
const claude = writeFakeClaudeStreamBin(env.binDir);
const scenarioFile = path.join(env.root, "scenario.json");
const logFile = path.join(env.root, "stream.log");
process.env.FAKE_CLAUDE_STREAM_SCENARIO = scenarioFile;
process.env.FAKE_CLAUDE_STREAM_LOG = logFile;

const SID = "44444444-4444-4444-8444-444444444444";
const ACCOUNT_A = "a1111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "b2222222-2222-4222-8222-222222222222";
const ACCOUNT_C = "c3333333-3333-4333-8333-333333333333";
const REMOVED = "d4444444-4444-4444-8444-444444444444";
for (const id of [ACCOUNT_A, ACCOUNT_B, ACCOUNT_C]) {
  await accounts.upsertAccount({
    id,
    email: `${id.slice(0, 4)}@example.com`,
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accounts.accountDir(id), { recursive: true });
}
let active = ACCOUNT_A;
const resolved: string[] = [];
let clock = 1_000_000;
let memory: { ok: true } | { ok: false; reason: string } = { ok: true };
const memoryReads: boolean[] = [];
const realMemoryCheck = svc.chatStreamTools.memoryCheck;

Object.assign(svc.chatStreamTools, {
  resolveClaude: () => Promise.resolve(claude),
  resolveAccount: (id: string) => {
    resolved.push(id);
    return Promise.resolve({ id });
  },
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: (fresh: boolean) => {
    memoryReads.push(fresh);
    return Promise.resolve(memory);
  },
  stopStream: stream.stopStream,
  now: () => clock,
});
const realStop = stream.stopStream;

function configure(over: { cap?: number; claudeArgs?: string } = {}): void {
  setOrchestrationConfig({
    linearApiKey: "",
    claudeArgs: over.claudeArgs ?? DEFAULT_CLAUDE_ARGS,
    chatIdleStopMinutes: 10,
    chatProcessCap: over.cap ?? 6,
    activeClaudeAccountId: active,
  });
}
configure();
const stopChats = await svc.startChats();

const made: string[] = [];
let seq = 0;

function scenario(turns: unknown[][], extra: object = {}): void {
  fs.writeFileSync(
    scenarioFile,
    JSON.stringify({ sessionId: SID, turns, ...extra }),
  );
}

function launches(): string[][] {
  if (!fs.existsSync(logFile)) return [];
  return fs
    .readFileSync(logFile, "utf8")
    .split("\n")
    .filter((l) => l.includes('"argv"'))
    .map((l) => (JSON.parse(l) as { argv: string[] }).argv);
}

async function newChat(over: Partial<ChatRow> = {}): Promise<string> {
  const id = `1b4e28ba-2fa1-4d2b-8f5c-${String(++seq).padStart(12, "0")}`;
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "chat-")));
  await svc.insertChat({
    id,
    title: "t",
    folder,
    scratch: true,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    lastMessageAt: "2026-12-12T00:00:00.000Z",
    ...over,
  });
  made.push(id);
  return id;
}

function idleAlive(id: string): Promise<void> {
  return waitFor(
    () => {
      const s = svc.chatStreamStatus(id);
      return Promise.resolve(
        s.alive && s.turn === "idle" && svc.chatRecord(id)?.state === "idle",
      );
    },
    5_000,
    `chat ${id} idle`,
  );
}

function running(id: string, requests = 0): Promise<void> {
  return waitFor(
    () => {
      const s = svc.chatStreamStatus(id);
      return Promise.resolve(
        s.turn === "running" && s.requests.length >= requests,
      );
    },
    5_000,
    `chat ${id} running`,
  );
}

afterEach(async () => {
  svc.chatStreamTools.stopStream = realStop;
  memory = { ok: true };
  active = ACCOUNT_A;
  resolved.length = 0;
  configure();
  await Promise.all(made.map((id) => realStop(svc.chatKey(id))));
  fs.rmSync(logFile, { force: true });
});

after(() => {
  stopChats();
  env.cleanup();
});

function storeSwapCeiling(swapCeilingMb: number): void {
  storedBoard = {
    key: DEFAULT_BOARD_KEY,
    policy: { ...defaultBoardPolicy(DEFAULT_BOARD_KEY), swapCeilingMb },
  } as Board;
}

test("a chat obeys the stored swap ceiling of the default board", async () => {
  try {
    recordMemory(4096, 9000);
    boardReads.length = 0;
    assert.equal((await realMemoryCheck(false)).ok, false);
    storeSwapCeiling(40960);
    assert.deepEqual(await realMemoryCheck(false), { ok: true });
    assert.deepEqual(new Set(boardReads), new Set([DEFAULT_BOARD_KEY]));

    recordMemory(4096, 6000);
    storedBoard = undefined;
    assert.deepEqual(await realMemoryCheck(false), { ok: true });
    storeSwapCeiling(4096);
    const lower = await realMemoryCheck(false);
    assert.equal(lower.ok, false);
    assert.match(lower.ok ? "" : lower.reason, /4096 MB ceiling/);
  } finally {
    storedBoard = undefined;
  }
});

test("a send starts the child and a second send uses the same child", async () => {
  scenario([
    [
      {
        type: "result",
        cost: 0.1,
        modelUsage: { x: { contextWindow: 200000 } },
      },
    ],
    [{ type: "result", cost: 0.2 }],
  ]);
  const id = await newChat();
  assert.equal(await svc.sendChatInput(id, "hello", []), "confirmed");
  await idleAlive(id);
  assert.equal(await svc.sendChatInput(id, "again", []), "confirmed");
  await waitFor(
    () => Promise.resolve((svc.chatRecord(id)?.cost ?? 0) > 0.25),
    5_000,
    "second turn cost",
  );
  await idleAlive(id);
  assert.equal(launches().length, 1);
  assert.equal(svc.chatRecord(id)?.claudeSessionId, SID);
  assert.equal(table.rows.get(id)?.claudeSessionId, SID);
  assert.equal(table.rows.get(id)?.contextMax, 200000);
});

test("a restart marks the lost turn and the next send resumes the stored conversation", async () => {
  scenario([[{ type: "wait" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "long task", []);
  await running(id);
  await waitFor(
    () => Promise.resolve(svc.chatRecord(id)?.claudeSessionId === SID),
    5_000,
    "claude session id",
  );
  await realStop(svc.chatKey(id));
  await new Promise((r) => setImmediate(r));
  assert.equal(table.rows.get(id)?.state, "working");

  await svc.markLostTurns();
  assert.equal(svc.chatRecord(id)?.state, "idle");
  assert.equal(svc.chatRecord(id)?.turnLost, true);
  assert.equal(svc.chatStreamStatus(id).notice, TURN_LOST_NOTICE);

  seedTranscript(id);
  fs.rmSync(logFile, { force: true });
  scenario([[{ type: "result", cost: 0.1 }]]);
  await svc.sendChatInput(id, "go on", []);
  await idleAlive(id);
  const [argv] = launches();
  assert.equal(argv[argv.indexOf("--resume") + 1], SID);
  assert.equal(svc.chatRecord(id)?.turnLost, false);
});

test("a missing conversation file starts a new conversation and sets the notice", async () => {
  scenario([[{ type: "result" }], [{ type: "result" }]]);
  const gone = "55555555-5555-4555-8555-555555555555";
  const id = await newChat({ claudeSessionId: gone });
  await svc.sendChatInput(id, "hello", []);
  await idleAlive(id);
  assert.equal(launches()[0].includes("--resume"), false);
  assert.equal(svc.chatStreamStatus(id).notice, CHAT_RESUME_LOST_NOTICE);
  assert.equal(svc.chatRecord(id)?.claudeSessionId, SID);
  await svc.sendChatInput(id, "next", []);
  assert.equal(svc.chatStreamStatus(id).notice, null);
});

test("an ask chat launches without the skip-permissions flag and a configured permission mode, a skip chat with the flag", async () => {
  configure({
    claudeArgs: `${DEFAULT_CLAUDE_ARGS} --permission-mode bypassPermissions --verbose`,
  });
  scenario([[{ type: "result" }]]);
  const ask = await newChat({ permissionMode: "ask" });
  await svc.sendChatInput(ask, "hi", []);
  await idleAlive(ask);
  const skip = await newChat({ permissionMode: "skip" });
  await svc.sendChatInput(skip, "hi", []);
  await idleAlive(skip);
  const [askArgv, skipArgv] = launches();
  assert.equal(askArgv.includes(DEFAULT_CLAUDE_ARGS), false);
  assert.equal(askArgv.includes("bypassPermissions"), false);
  assert.equal(askArgv[askArgv.indexOf("--permission-mode") + 1], "manual");
  assert.equal(askArgv.includes("--verbose"), true);
  assert.equal(askArgv.includes("--permission-prompt-tool"), true);
  assert.equal(skipArgv.includes(DEFAULT_CLAUDE_ARGS), true);
  assert.equal(skipArgv.includes("--permission-mode"), false);
  for (const argv of [askArgv, skipArgv]) {
    assert.equal(argv[argv.indexOf("--settings") + 1], vaultSettingsJson());
  }
});

test("the idle stop never stops a chat with a running turn, an open request or a held message", async () => {
  scenario([[{ type: "wait" }]]);
  const turn = await newChat();
  await svc.sendChatInput(turn, "work", []);
  await running(turn);
  assert.equal(await svc.sendChatInput(turn, "held", []), "queued");
  scenario([[{ type: "ask", tool: "Bash", input: { command: "ls" } }]]);
  const asking = await newChat();
  await svc.sendChatInput(asking, "ask me", []);
  await running(asking, 1);
  scenario([[{ type: "result" }]]);
  const idle = await newChat();
  await svc.sendChatInput(idle, "hi", []);
  await idleAlive(idle);

  const launchOrder = [turn, asking, idle];
  const tickTime = Date.now();
  assert.deepEqual(svc.idleStopTick(clock + 60 * 60_000), [idle]);

  function assertAlive(id: string, expected: boolean): void {
    const alive = svc.chatStreamStatus(id).alive;
    if (alive === expected) return;
    const lines = fs.readFileSync(logFile, "utf8").split("\n");
    const launch = lines.filter((line) => line.includes('"argv"'))[
      launchOrder.indexOf(id)
    ];
    const pid = launch
      ? (JSON.parse(launch) as { pid: number }).pid
      : "unknown";
    const exits = lines.filter((line) => line.includes('"signal"'));
    assert.equal(
      alive,
      expected,
      `chat ${id} pid=${pid} alive=${alive} expected=${expected} tickTime=${tickTime} exits=[${exits.join(", ")}]`,
    );
  }

  await waitFor(
    () => Promise.resolve(!svc.chatStreamStatus(idle).alive),
    5_000,
    "idle chat stopped",
  ).catch((error: unknown) => {
    assertAlive(idle, false);
    throw error;
  });
  assertAlive(idle, false);
  assert.equal(svc.chatStreamStatus(idle).notice, null);
  assertAlive(turn, true);
  assertAlive(asking, true);
  assert.deepEqual(svc.idleStopTick(clock + 60 * 60_000), []);
});

test("a chat idle for less than the set minutes keeps its process", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(svc.idleStopTick(clock + 9 * 60_000), []);
});

test("a send during an idle stop waits for the stop and then goes", async () => {
  scenario([[{ type: "result" }], [{ type: "result" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  svc.chatStreamTools.stopStream = async (key, why) => {
    await gate;
    return realStop(key, why);
  };
  assert.deepEqual(svc.idleStopTick(clock + 60 * 60_000), [id]);
  const send = svc.sendChatInput(id, "after the stop", []);
  setTimeout(release, 50);
  assert.equal(await send, "confirmed");
  await idleAlive(id);
  assert.equal(launches().length, 2);
});

test("a new chat over the cap stops the oldest idle chat", async () => {
  configure({ cap: 2 });
  scenario([[{ type: "result" }]]);
  const oldest = await newChat();
  await svc.sendChatInput(oldest, "a", []);
  await idleAlive(oldest);
  clock += 1_000;
  const newer = await newChat();
  await svc.sendChatInput(newer, "b", []);
  await idleAlive(newer);
  clock += 1_000;
  const third = await newChat();
  await svc.sendChatInput(third, "c", []);
  await idleAlive(third);
  assert.equal(svc.chatStreamStatus(oldest).alive, false);
  assert.equal(svc.chatStreamStatus(newer).alive, true);
});

test("with the cap of chats working, a send to another chat is refused with the cap message", async () => {
  configure({ cap: 2 });
  scenario([[{ type: "wait" }]]);
  const a = await newChat();
  await svc.sendChatInput(a, "a", []);
  await running(a);
  const b = await newChat();
  await svc.sendChatInput(b, "b", []);
  await running(b);
  const c = await newChat();
  await assert.rejects(svc.sendChatInput(c, "c", []), {
    name: "ConflictError",
    code: "chat-cap-reached",
    details: { reason: chatCapRefusal(2), message: chatCapRefusal(2) },
  });
  assert.equal(svc.chatStreamStatus(c).alive, false);
});

test("low memory stops an idle chat first, then refuses with the reason when no idle chat is left", async () => {
  scenario([[{ type: "result" }]]);
  const idle = await newChat();
  await svc.sendChatInput(idle, "hi", []);
  await idleAlive(idle);
  memoryReads.length = 0;
  memory = {
    ok: false,
    reason: "free memory 10 MB is below the 1024 MB floor",
  };
  const id = await newChat();
  await assert.rejects(svc.sendChatInput(id, "hello", []), (err: unknown) => {
    const e = err as { code?: string; details?: { reason?: string } };
    return (
      e.code === "memory-pressure" &&
      (e.details?.reason ?? "").includes("free memory 10 MB")
    );
  });
  assert.deepEqual(memoryReads, [false, true]);
  assert.equal(svc.chatStreamStatus(idle).alive, false);
  assert.equal(svc.chatStreamStatus(id).alive, false);
});

function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

test("a delete that starts while a send launches stops the new process, and the send is refused", async (t) => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  const key = svc.chatKey(id);
  const launch = gate();
  t.mock.method(svc.chatStreamTools, "prepareAccountDir", () => launch.wait);
  const send = svc.sendChatInput(id, "hi", []);
  await waitFor(
    () => Promise.resolve(stream.streamLaunching(key)),
    5_000,
    "launch in flight",
  );
  const refused = assert.rejects(send, { code: "session-busy" });
  const remove = svc.removeChat(id);
  launch.open();
  await remove;
  await refused;
  assert.equal(launches().length, 1);
  assert.equal(stream.streamStatus(id, key).alive, false);
  assert.equal(stream.streamLaunching(key), false);
  assert.equal(table.rows.has(id), false);
});

test("a send that passed the chat check before a delete reaches the launch after the stop and is refused", async (t) => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  const key = svc.chatKey(id);
  const rowDelete = gate();
  const realDelete = table.deleteChat;
  let sendSettledAtRowDelete: boolean | null = null;
  let sendSettled = false;
  t.mock.method(table, "deleteChat", async (rowId: string) => {
    sendSettledAtRowDelete = sendSettled;
    await rowDelete.wait;
    return realDelete(rowId);
  });
  const send = svc.sendChatInput(id, "hi", []);
  void send.catch(() => {}).finally(() => (sendSettled = true));
  const remove = svc.removeChat(id);
  await assert.rejects(send, { code: "unknown-session" });
  rowDelete.open();
  await remove;
  assert.equal(sendSettledAtRowDelete, false);
  assert.equal(launches().length, 0);
  assert.equal(stream.streamLaunching(key), false);
  assert.equal(table.rows.has(id), false);
});

test("a delete that fails keeps the writes of the process made during the stop", async (t) => {
  scenario([
    [
      { type: "wait", ms: 100 },
      { type: "result", cost: 0.5 },
    ],
  ]);
  const id = await newChat();
  const key = svc.chatKey(id);
  await svc.sendChatInput(id, "hi", []);
  await running(id);
  t.mock.method(svc.chatStreamTools, "stopStream", async () => {
    await waitFor(
      () => Promise.resolve(stream.streamStatus(id, key).turn === "idle"),
      5_000,
      "turn end during the stop",
    );
    throw new Error("stuck");
  });
  await assert.rejects(svc.removeChat(id), { code: "chat-delete-failed" });
  for (const chat of [svc.chatRecord(id), table.rows.get(id)]) {
    assert.equal(chat?.state, "idle");
    assert.equal(chat?.cost, 0.5);
  }
});

function seedTranscript(id: string): void {
  const chat = svc.chatRecord(id);
  const dir = projectsDirOf(
    accounts.accountDir(chat?.claudeAccountId ?? ""),
    chat?.folder ?? "",
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), "");
}

function stopped(id: string): Promise<void> {
  return waitFor(
    () => Promise.resolve(!svc.chatStreamStatus(id).alive),
    5_000,
    `chat ${id} stopped`,
  );
}

test("a chat with no pick launches on the active account and stores no pick, also when an older launch recorded another account", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat({ claudeAccountId: ACCOUNT_C });
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_A]);
  assert.equal(svc.chatRecord(id)?.pickedAccountId, undefined);
  assert.equal(svc.chatRecord(id)?.claudeAccountId, ACCOUNT_A);
  assert.deepEqual(svc.chatAccountView(svc.chatRecord(id)!), {
    claudeAccountId: ACCOUNT_A,
    accountPinned: false,
  });
});

test("a chat with a pick launches on it after the active account changed", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat({ pickedAccountId: ACCOUNT_B });
  active = ACCOUNT_C;
  configure();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_B]);
});

test("a pick on an idle chat moves it now and the next message resumes the same conversation on the new account", async () => {
  scenario([[{ type: "result" }], [{ type: "result" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  seedTranscript(id);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "moved");
  await stopped(id);
  assert.equal(svc.chatRecord(id)?.pickedAccountId, ACCOUNT_B);
  assert.equal(table.rows.get(id)?.pickedAccountId, ACCOUNT_B);
  fs.rmSync(logFile, { force: true });
  await svc.sendChatInput(id, "next", []);
  await idleAlive(id);
  const [argv] = launches();
  assert.equal(argv[argv.indexOf("--resume") + 1], SID);
  assert.equal(svc.chatRecord(id)?.resumeLost, undefined);
  assert.equal(resolved.at(-1), ACCOUNT_B);
  assert.equal(
    svc.chatAccountView(svc.chatRecord(id)!).claudeAccountId,
    ACCOUNT_B,
  );
});

test("a move whose stop fails refuses instead of answering moved while the child runs on the old account", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  svc.chatStreamTools.stopStream = () => Promise.reject(new Error("stuck"));
  await assert.rejects(svc.moveChatAccount(id, ACCOUNT_B), {
    code: "chat-move-stop-failed",
  });
  assert.equal(
    svc.chatAccountView(svc.chatRecord(id)!).claudeAccountId,
    ACCOUNT_A,
  );
});

test("a pick on a chat with no process is recorded and the next send uses it", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_C), "moved");
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_C]);
});

test("a pick of the account the chat runs on pins it and answers same", async () => {
  const id = await newChat();
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_A), "same");
  assert.equal(svc.chatRecord(id)?.pickedAccountId, ACCOUNT_A);
  assert.equal(svc.chatAccountView(svc.chatRecord(id)!).accountPinned, true);
});

test("two picks while Claude answers wait for the turn end, the last one wins and one move runs", async () => {
  scenario([
    [
      { type: "text", text: "working" },
      { type: "wait", ms: 400 },
      { type: "result" },
    ],
    [{ type: "result" }],
  ]);
  const id = await newChat();
  await svc.sendChatInput(id, "long", []);
  await running(id);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "queued");
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_C), "queued");
  assert.equal(svc.chatRecord(id)?.pendingClaudeAccountId, ACCOUNT_C);
  assert.equal(svc.chatStreamStatus(id).alive, true);
  await waitFor(
    () => Promise.resolve(svc.chatRecord(id)?.pickedAccountId === ACCOUNT_C),
    5_000,
    "queued pick applied",
  );
  await stopped(id);
  assert.equal(svc.chatRecord(id)?.pendingClaudeAccountId, undefined);
  await svc.sendChatInput(id, "next", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_A, ACCOUNT_C]);
});

test("a pick while a question is open waits, and the question stays answerable", async () => {
  scenario([[{ type: "ask", tool: "Bash", input: { command: "ls" } }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "ask me", []);
  await running(id, 1);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "queued");
  assert.equal(svc.chatStreamStatus(id).requests.length, 1);
  assert.equal(svc.chatRecord(id)?.pickedAccountId, undefined);
});

test("a queued pick written before a restart applies at the next launch", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat({ pendingClaudeAccountId: ACCOUNT_B });
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_B]);
  assert.equal(table.rows.get(id)?.pickedAccountId, ACCOUNT_B);
  assert.equal(table.rows.get(id)?.pendingClaudeAccountId, undefined);
});

test("a queued pick of a removed account is dropped and the chat stays on its account", async () => {
  scenario([[{ type: "result" }]]);
  const id = await newChat({ pendingClaudeAccountId: REMOVED });
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_A]);
  assert.equal(svc.chatRecord(id)?.pendingClaudeAccountId, undefined);
  assert.equal(svc.chatRecord(id)?.pickedAccountId, undefined);
});

test("an unknown account id cannot launch a chat", async () => {
  const id = await newChat({ pickedAccountId: "codex" });
  await assert.rejects(svc.sendChatInput(id, "hi", []), {
    code: "account-unknown",
  });
  assert.deepEqual(resolved, []);
});

test("a picked account that was removed refuses the send with the composer copy, and a pick of it is refused", async () => {
  const id = await newChat({ pickedAccountId: REMOVED });
  await assert.rejects(svc.sendChatInput(id, "hi", []), {
    code: "account-unknown",
    details: { message: accounts.REMOVED_ACCOUNT_MESSAGE },
  });
  assert.deepEqual(resolved, []);
  const other = await newChat();
  await assert.rejects(svc.moveChatAccount(other, REMOVED), {
    code: "account-unknown",
  });
  assert.equal(svc.chatRecord(other)?.pickedAccountId, undefined);
});

test("the header switch moves an idle chat with a pick, queues a busy one under all, skips it under idle, and leaves a chat with no pick", async () => {
  scenario([[{ type: "result" }]]);
  const idle = await newChat({ pickedAccountId: ACCOUNT_B });
  await svc.sendChatInput(idle, "hi", []);
  await idleAlive(idle);
  scenario([[{ type: "wait" }]]);
  const busy = await newChat({ pickedAccountId: ACCOUNT_B });
  await svc.sendChatInput(busy, "long", []);
  await running(busy);
  const free = await newChat();

  accountEvents.length = 0;
  const skip = await svc.applyChatAccountChoice("idle", ACCOUNT_C);
  assert.deepEqual(
    skip.skipped.map((s) => s.cardId),
    [busy],
  );
  assert.equal(svc.chatRecord(busy)?.pendingClaudeAccountId, undefined);

  const all = await svc.applyChatAccountChoice("all", ACCOUNT_C);
  assert.deepEqual(
    all.queued.map((s) => s.cardId),
    [busy],
  );
  assert.equal(svc.chatRecord(busy)?.pendingClaudeAccountId, ACCOUNT_C);
  assert.equal(svc.chatRecord(idle)?.pickedAccountId, ACCOUNT_C);
  assert.equal(svc.chatRecord(free)?.pickedAccountId, undefined);
  assert.equal(svc.chatStreamStatus(idle).alive, false);
  assert.ok(
    accountEvents.every((e) => e.type === "account_moved" && !e.cardId),
  );
  assert.ok(accountEvents.some((e) => /chats moved to /.test(e.reason)));
  assert.ok(accountEvents.some((e) => /chats queued for /.test(e.reason)));
});

test("one header switch records one account event for all the chats it moves, and none when it moves nothing", async () => {
  await newChat({ pickedAccountId: ACCOUNT_B });
  await newChat({ pickedAccountId: ACCOUNT_B });
  await newChat({ pickedAccountId: ACCOUNT_B });
  accountEvents.length = 0;
  const first = await svc.applyChatAccountChoice("idle", ACCOUNT_C);
  assert.ok(first.moved.length >= 3);
  assert.equal(accountEvents.length, 1);
  assert.ok(!accountEvents[0]?.cardId);
  const second = await svc.applyChatAccountChoice("idle", ACCOUNT_C);
  assert.equal(second.moved.length, 0);
  assert.equal(accountEvents.length, 1);
});

test("a move to an account that does not offer the model of the chat drops the model, sets the note and launches with no model flag", async (t) => {
  const haiku = "claude-haiku-5-5";
  const cliModel = (value: string, displayName: string) => ({
    value,
    displayName,
    supportedEffortLevels: ["low"],
  });
  const opus = cliModel("claude-opus-5-5", "Opus 5.5");
  scenario([[{ type: "result" }]], {
    modelsByConfigDir: {
      [accounts.accountDir(ACCOUNT_A)]: [cliModel(haiku, "Haiku 5.5"), opus],
      [accounts.accountDir(ACCOUNT_B)]: [opus],
    },
  });
  t.mock.method(svc.chatStreamTools, "resolveAccount", (id: string) => {
    resolved.push(id);
    return Promise.resolve({ id, configDir: accounts.accountDir(id) });
  });
  const probe = await newChat({ pickedAccountId: ACCOUNT_B });
  await svc.sendChatInput(probe, "hi", []);
  await idleAlive(probe);
  await waitFor(
    () => Promise.resolve(stream.accountModelList(ACCOUNT_B) !== undefined),
    5_000,
    "model list of account B",
  );
  const id = await newChat({ modelChoice: { model: haiku } });
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  assert.equal(launches().at(-1)?.includes(haiku), true);
  seedTranscript(id);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "moved");
  await stopped(id);
  assert.equal(svc.chatRecord(id)?.modelChoice?.model, undefined);
  assert.equal(table.rows.get(id)?.modelChoice?.model, undefined);
  const state = await svc.chatModelState(id);
  assert.equal(state.model, null);
  assert.equal(
    state.note,
    `${haiku} is not on ${await accounts.accountLabel(ACCOUNT_B)}. This session uses the default model of the account.`,
  );
  fs.rmSync(logFile, { force: true });
  await svc.sendChatInput(id, "next", []);
  await idleAlive(id);
  const [argv] = launches();
  assert.equal(argv.includes("--model"), false);
  assert.equal(argv.includes(haiku), false);
  assert.equal(argv[argv.indexOf("--resume") + 1], SID);
  assert.equal(resolved.at(-1), ACCOUNT_B);
});

test("a chat whose turn ended on a usage limit moves at once and sends the continue prompt on the new account", async () => {
  scenario([
    [
      { type: "rate_limit", status: "rejected" },
      { type: "result", error: true, text: "usage limit" },
    ],
  ]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await waitFor(
    () => Promise.resolve(svc.chatRecord(id)?.state === "usage_limit_wait"),
    5_000,
    "usage limit wait",
  );
  assert.equal(svc.chatStreamStatus(id).alive, true);
  seedTranscript(id);
  scenario([[{ type: "result" }]]);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "moved");
  const lines = () =>
    fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean);
  const afterSecondLaunch = () => {
    const all = lines();
    const second = all
      .map((l, i) => [l, i] as const)
      .filter(([l]) => l.includes('"argv"'))[1]?.[1];
    return second === undefined ? [] : all.slice(second + 1);
  };
  await waitFor(
    () =>
      Promise.resolve(
        afterSecondLaunch().some(
          (l) => l.includes('"stdin"') && l.includes("Continue."),
        ),
      ),
    5_000,
    "continue prompt on the new child",
  );
  const argv = launches()[1];
  assert.equal(argv[argv.indexOf("--resume") + 1], SID);
  assert.deepEqual(resolved, [ACCOUNT_A, ACCOUNT_B]);
});

test("a send during the stop of a move waits for the stop and resumes the conversation on the new account", async (t) => {
  scenario([[{ type: "result" }]]);
  const id = await newChat();
  await svc.sendChatInput(id, "hi", []);
  await idleAlive(id);
  seedTranscript(id);
  const entered = gate();
  const release = gate();
  t.mock.method(svc.chatStreamTools, "stopStream", async (key: string) => {
    entered.open();
    await release.wait;
    return realStop(key);
  });
  const move = svc.moveChatAccount(id, ACCOUNT_B);
  await entered.wait;
  const send = svc.sendChatInput(id, "next", []);
  release.open();
  assert.equal(await move, "moved");
  assert.equal(await send, "confirmed");
  await idleAlive(id);
  assert.deepEqual(resolved, [ACCOUNT_A, ACCOUNT_B]);
  const argv = launches()[1];
  assert.equal(argv[argv.indexOf("--resume") + 1], SID);
});

test("a header switch to another account drops a queued pick, so a stale target never fires", async () => {
  const id = await newChat({ pendingClaudeAccountId: ACCOUNT_B });
  await svc.applyChatAccountChoice("none", ACCOUNT_C);
  assert.equal(svc.chatRecord(id)?.pendingClaudeAccountId, undefined);
});

function chatState(id: string, want: string): Promise<void> {
  return waitFor(
    () => Promise.resolve(svc.chatRecord(id)?.state === want),
    5_000,
    `chat state ${want}`,
  );
}

test("the chat state follows the turn: working, a question, a permission request, the turn end and an exit", async () => {
  const questions = [
    { question: "Which size?", options: [{ label: "S" }, { label: "L" }] },
  ];
  scenario([
    [{ type: "wait", ms: 300 }],
    [{ type: "ask", tool: "AskUserQuestion", input: { questions } }],
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
    [{ type: "crash", code: 3 }],
  ]);
  const id = await newChat();
  await svc.sendChatInput(id, "work", []);
  await chatState(id, "working");
  await idleAlive(id);
  for (const asking of ["needs_input", "permission_prompt"]) {
    await svc.sendChatInput(id, "ask me", []);
    await chatState(id, asking);
    await stream.interruptStream(id, svc.chatKey(id));
    await idleAlive(id);
  }
  await svc.sendChatInput(id, "fail now", []);
  await waitFor(
    () => Promise.resolve(!svc.chatStreamStatus(id).alive),
    5_000,
    "chat exit",
  );
  await chatState(id, "idle");
});

test(
  "a chat whose turn ended while its subagent still runs does not read as idle",
  { todo: "the end of a stream turn ignores the work that still runs" },
  async () => {
    scenario([[{ type: "subagent", open: true }, { type: "result" }]]);
    const id = await newChat();
    await svc.sendChatInput(id, "start a helper", []);
    await waitFor(
      () => Promise.resolve(svc.chatStreamStatus(id).turn === "idle"),
      5_000,
      "turn end",
    );
    await new Promise((r) => setImmediate(r));
    const log = fs.readFileSync(logFile, "utf8");
    assert.match(log, /"subagent":"open"/);
    assert.doesNotMatch(log, /"subagent":"done"/);
    assert.notEqual(
      svc.chatRecord(id)?.state,
      "idle",
      "In progress rule: a chat with background work must not read as idle",
    );
  },
);

test("a clear stores the new conversation id, and a restart resumes it", async () => {
  const id = await newChat();
  const cleared = "66666666-6666-4666-8666-666666666666";
  scenario([[{ type: "result" }], [{ type: "result" }]], {
    projectsDir: projectsDirOf(
      accounts.accountDir(active),
      svc.chatRecord(id)?.folder ?? "",
    ),
    clearIds: [cleared],
  });
  await svc.sendChatInput(id, "hello", []);
  await idleAlive(id);
  await svc.sendChatInput(id, "/clear", []);
  await waitFor(
    () => Promise.resolve(svc.chatRecord(id)?.claudeSessionId === cleared),
    5_000,
    "the new conversation id",
  );
  await idleAlive(id);
  assert.equal(table.rows.get(id)?.claudeSessionId, cleared);
  await realStop(svc.chatKey(id));
  fs.rmSync(logFile, { force: true });
  await svc.sendChatInput(id, "after", []);
  await idleAlive(id);
  const [argv] = launches();
  assert.equal(argv[argv.indexOf("--resume") + 1], cleared);
  assert.equal(svc.chatStreamStatus(id).notice, null);
  assert.equal(svc.chatRecord(id)?.claudeSessionId, cleared);
});

test("a clear whose new conversation file is not written yet keeps the timeline on the previous file", async () => {
  const { ownedTranscriptPage } =
    await import("../../services/orchestration/session-transcript.js");
  const id = await newChat({
    claudeSessionId: SID,
    claudeAccountId: ACCOUNT_A,
  });
  seedTranscript(id);
  const key = svc.chatKey(id);
  assert.equal((await ownedTranscriptPage(key, { limit: 50 })).found, true);
  const chat = svc.chatRecord(id);
  assert.ok(chat);
  await svc.insertChat({
    ...chat,
    claudeSessionId: "77777777-7777-4777-8777-777777777777",
  });
  assert.equal((await ownedTranscriptPage(key, { limit: 50 })).found, true);
});

test(
  "fresh and resumed chat processes receive the complete arguments and environment keys",
  { timeout: 5000 },
  async (t) => {
    const saved = process.env;
    t.after(() => {
      process.env = saved;
    });
    const probe = path.join(env.binDir, "probe.mjs");
    fs.writeFileSync(
      probe,
      `#!${process.execPath}
import fs from "node:fs";
fs.writeFileSync("launch.json",JSON.stringify({argv:process.argv.slice(2),keys:Object.keys(process.env).filter(k=>k!=="__CF_USER_TEXT_ENCODING").sort()}));

import("./fake-claude-stream.mjs");
`,
      { mode: 0o755 },
    );
    t.mock.method(svc.chatStreamTools, "resolveClaude", () =>
      Promise.resolve(probe),
    );
    scenario([[{ type: "result", cost: 1 }]]);
    process.env = {
      HOME: env.home,
      PATH: env.binDir,
      DISPATCH_SECRET: "hidden",
      FAKE_CLAUDE_STREAM_SCENARIO: scenarioFile,
    };
    for (const resume of [false, true]) {
      const id = await newChat(
        resume ? { claudeSessionId: SID, claudeAccountId: ACCOUNT_A } : {},
      );
      if (resume) seedTranscript(id);
      const folder = svc.chatRecord(id)!.folder;
      const file = path.join(folder, "launch.json");
      const done = gate();
      const put = table.putChat;
      const spy = t.mock.method(table, "putChat", (row: ChatRow) => {
        if (row.id === id && row.cost === 1) done.open();
        return put(row);
      });
      try {
        await svc.sendChatInput(id, "hello", []);
        await done.wait;
        const settings = vaultSettingsJson();
        assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
          argv: resume
            ? [
                "--permission-mode",
                "manual",
                "--settings",
                settings,
                "--resume",
                SID,
                "-p",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--permission-prompt-tool",
                "stdio",
              ]
            : [
                "--permission-mode",
                "manual",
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
              ],
          keys: ["FAKE_CLAUDE_STREAM_SCENARIO", "HOME", "PATH"],
        });
      } finally {
        spy.mock.restore();
        await realStop(svc.chatKey(id));
      }
    }
  },
);

const { store } = await import("../../store/board.store.js");
await store.load();
const messageQueue = () => store.messageQueue();
async function failedRow(id: string) {
  const row = () => messageQueue().records?.find(id);
  await waitFor(
    () => Promise.resolve(row()?.state === "failed"),
    5000,
    "failed first send",
  );
  return row();
}
function useStoredQueue(t: import("node:test").TestContext) {
  Object.assign(table, { messageQueue });
  t.after(() => {
    Reflect.deleteProperty(table, "messageQueue");
  });
}
test("a stalled renewal explains a failed first chat send", async (t) => {
  const { ConflictError } = await import("../../shared/errors/index.js");
  useStoredQueue(t);
  const { RENEWAL_STUCK_CODE } =
    await import("../../../shared/account-chain.js");
  const id = await newChat();
  t.mock.method(svc.chatStreamTools, "prepareAccountDir", () =>
    Promise.reject(new ConflictError(RENEWAL_STUCK_CODE)),
  );
  await svc.sendChatInput(id, "hello", [], true);
  assert.equal((await failedRow(id))?.reason, RENEWAL_STUCK_CODE);
});

test("a failed first send shows only the last redacted stderr line", async (t) => {
  useStoredQueue(t);
  scenario([], {
    startupError: "details\nAccess denied for person@example.org\n",
  });
  const id = await newChat();
  await svc.sendChatInput(id, "hello", [], true);
  assert.equal((await failedRow(id))?.reason, "unknown");
  assert.equal(
    svc.chatStreamStatus(id).notice,
    'Claude exited (code 1): Access denied for <email>. Your last message got no answer: "hello". Send a message to start it again.',
  );
});

test("a missing worktree leaves the turn idle and writes no message or attachment", async (t) => {
  const { tempRepoWithWorkspace } =
    await import("../../test-support/git-fixtures.js");
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(ws, "missing");
  const id = await newChat({
    scratch: false,
    folder,
    worktree: { repo, branch: "chat/12345678" },
  });
  const writes = table.writes.length;
  const starts = launches().length;
  await assert.rejects(
    svc.sendChatInput(id, "hello", [{ name: "a.png", data: "AA==" }]),
    { status: 409, code: "worktree-missing" },
  );
  assert.equal(launches().length, starts);
  assert.equal(table.writes.length, writes);
  assert.equal(svc.chatStreamStatus(id).turn, "idle");
  assert.equal(svc.requireChat(id).state, "idle");
  assert.equal(fs.existsSync(folder), false);
});

test("removing a chat forgets its partial answer", async () => {
  const { streamAnswer, subscribeChat } =
    await import("../../shared/session-activity.js");
  const id = await newChat();
  const key = svc.chatKey(id);
  const answer = streamAnswer(key);
  answer.append("partial");
  answer.stop();
  await svc.removeChat(id);
  subscribeChat(key, () => assert.fail("deleted chat replayed"))();
});

test("a chat keeps unknown fields after a title change", async () => {
  const id = await newChat();
  const row = { ...svc.requireChat(id), id: id + "a", extra: "keep" };
  await table.putChat(row);
  const old = svc.requireChat(row.id);
  const { sessionProvider } = await import("../../../shared/active-session.js");

  assert.equal(sessionProvider(old), "claude");

  await svc.changeChat(row.id, (chat) => {
    chat.title = "changed";
  });
  const saved = table.getChat(row.id)!;
  assert.equal(saved.title, "changed");
  assert.equal(Reflect.get(saved, "extra"), "keep");
});

test("the chat model list rejects an unknown provider", async () => {
  const id = await newChat({ provider: "missing" });
  assert.throws(() => svc.chatModelState(id), UnknownProviderError);
});

test("a refused Codex send preserves the thread when the log is missing", async (t) => {
  const provider = svc.chatStreamTools.lookupProvider("codex");
  t.mock.method(provider, "detect", () =>
    Promise.resolve({ state: "ready", version: null, tested: true }),
  );
  const error = new Error("open failed");
  const rejectOpen: typeof provider.open = () => Promise.reject(error);
  const open = t.mock.method(provider, "open", rejectOpen);
  t.mock.method(provider, "stop", () => Promise.resolve(), {});
  const thread = "01950c5a-49b8-73d2-8c4d-f7b3b682bffe";
  const id = await newChat({ provider: "codex", claudeSessionId: thread });
  try {
    const writes = table.writes.length;
    await assert.rejects(svc.sendChatInput(id, "continue", []), error);
    assert.equal(open.mock.calls[0].arguments[0]?.nativeId, thread);
    assert.equal(svc.chatRecord(id)?.claudeSessionId, thread);
    assert.equal(svc.chatRecord(id)?.resumeLost, undefined);
    assert.equal(table.writes.length, writes);
  } finally {
    await svc.removeChat(id);
  }
});

function recoveryClock(t: import("node:test").TestContext, live = false) {
  let now = Date.parse("2026-10-01T12:00:00Z");
  const resetAt = new Date(now + 60000).toISOString();
  const timers = new Set<() => Promise<void>>();
  const sent: string[] = [];
  let fail = false;
  t.mock.method(svc.chatStreamTools, "now", () => now);
  t.mock.method(svc.chatStreamTools, "setTimer", (run: () => Promise<void>) => {
    timers.add(run);
    return () => {
      timers.delete(run);
    };
  });
  if (!live)
    t.mock.method(
      svc.chatStreamTools,
      "sendInput",
      (_target: unknown, text: string) => {
        sent.push(text);
        if (fail) return Promise.reject(new Error("failed"));
        return Promise.resolve("confirmed");
      },
    );
  return {
    resetAt,
    timers,
    sent,
    failSend: (value: boolean) => {
      fail = value;
    },
    advance: (minutes = 1) => {
      now += minutes * 60000;
    },
    fire: async () => {
      for (const task of [...timers]) await task();
    },
  };
}

for (const passed of [false, true]) {
  test(
    "boot resumes a stored limit once " + (passed ? "after reset" : "at reset"),
    async (t) => {
      const c = recoveryClock(t, true);
      const id = await newChat({
        state: "usage_limit_wait",
        limitRecovery: { resetAt: c.resetAt, autoResume: true },
      });
      mockChatProvider(t, svc.requireChat(id), c.sent);
      if (passed) c.advance();
      const close = await svc.startChats();
      try {
        assert.equal(c.timers.size, 1);
        if (!passed) c.advance();
        await c.fire();
        await c.fire();
        assert.deepEqual(c.sent, ["Continue."]);
        assert.equal(svc.requireChat(id).limitRecovery, undefined);
      } finally {
        close();
      }
    },
  );
}

for (const action of ["stop", "delete", "cancel"]) {
  test(action + " cancels the armed reset", async (t) => {
    const c = recoveryClock(t);
    const id = await newChat({
      state: "usage_limit_wait",
      limitRecovery: { resetAt: c.resetAt, autoResume: false },
    });
    await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
    const [late] = c.timers;
    assert.ok(late);
    if (action === "delete") await svc.removeChat(id);
    else if (action === "stop") await svc.interruptChat(id);
    else if (action === "cancel")
      await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: false });
    assert.equal(c.timers.size, 0);
    c.advance();
    await late();
    assert.ok(!c.sent.includes("Continue."));
    assert.equal(
      svc.chatRecord(id)?.limitRecovery?.autoResume,
      action === "stop" || action === "cancel" ? false : undefined,
    );
  });
}

test("two resume now requests dispatch once and a failed send can be retried by hand", async (t) => {
  const c = recoveryClock(t);
  const id = await newChat({
    state: "usage_limit_wait",
    limitRecovery: { resetAt: c.resetAt, autoResume: false },
  });
  c.advance();
  const arm = () =>
    svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  c.failSend(true);
  await Promise.all([arm(), arm()]);
  await c.fire();
  assert.deepEqual(c.sent, ["Continue."]);
  c.failSend(false);
  assert.deepEqual(svc.requireChat(id).limitRecovery, {
    resetAt: c.resetAt,
    autoResume: false,
  });
  assert.equal(c.timers.size, 0);
  await Promise.all([arm(), arm()]);
  await c.fire();
  assert.deepEqual(c.sent, ["Continue.", "Continue."]);
});

test("a live move takes the armed continuation even if its timer wakes during the move", async (t) => {
  const c = recoveryClock(t, true);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  open.onLine?.("", {
    kind: "rate_limit",
    status: "rejected",
    resetAt: c.resetAt,
  });
  open.onLine?.("", {
    kind: "result",
    subtype: "error",
    isError: true,
    totalCostUsd: null,
    text: "",
  });
  assert.deepEqual(svc.requireChat(id).limitRecovery, {
    resetAt: c.resetAt,
    autoResume: false,
  });
  await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  const move = svc.moveChatAccount(id, ACCOUNT_B);
  c.advance();
  await Promise.all([move, c.fire()]);
  assert.deepEqual(c.sent, ["Continue."]);
  assert.equal(svc.requireChat(id).limitRecovery, undefined);
});

function mockChatProvider(
  t: import("node:test").TestContext,
  chat: Pick<ChatRow, "provider">,
  sent: string[],
  delivered?: () => void,
) {
  const provider = svc.chatStreamTools.lookupProvider(
    chat.provider ?? "claude",
  );
  const open: typeof provider.open = (args) => {
    const session: Awaited<ReturnType<typeof provider.open>> = {
      nativeId: "",
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      },
      terminal: () => null,
      history: () => Promise.resolve({ events: [], cursor: null }),
      configure: (options) => Promise.resolve(options),
      answer: () => assert.fail("unexpected answer"),
      cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
      send(content) {
        if (typeof content === "string" && content !== "hello")
          sent.push(content);
        delivered?.();
        return Promise.resolve({ turnId: "turn" });
      },
      close() {
        args.onExit?.({ code: 0, signal: null });
        return Promise.resolve();
      },
    };
    args.onOpen?.(session);
    return Promise.resolve(session);
  };
  return t.mock.method(provider, "open", open);
}

async function openLimitedStream(
  t: import("node:test").TestContext,
  id: string,
  sent: string[],
) {
  const mock = mockChatProvider(t, svc.requireChat(id), sent);
  await stream.startStream(
    id,
    svc.chatKey(id),
    { argv: [], env: {}, cwd: env.root },
    "hello",
  );
  return mock.mock.calls[0].arguments[0];
}

test("Codex refusals rearm through the send path then a successful turn clears recovery", async (t) => {
  const c = recoveryClock(t, true);
  const id = await newChat({ provider: "codex" });
  const open = await openLimitedStream(t, id, c.sent);
  const base = {
    sessionId: open.sessionId,
    at: c.resetAt,
    turnId: "turn",
    seq: 1,
  };
  const reject = (retryAt?: string) =>
    open.onEvent?.({
      ...base,
      type: "turn.ended",
      status: "failed",
      code: "limit",
      failure: {
        kind: "limit",
        retry: "at",
        code: "limit",
        message: "Limit",
        retryAt,
      },
    });
  reject(c.resetAt);
  assert.equal(svc.requireChat(id).state, "usage_limit_wait");
  await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  c.advance();
  await c.fire();
  let elapsed = 0;
  for (const delay of [2, 5, 15]) {
    reject(c.resetAt);
    elapsed += delay;
    assert.equal(
      svc.requireChat(id).limitRecovery?.resetAt,
      new Date(Date.parse(c.resetAt) + elapsed * 60000).toISOString(),
    );
    c.advance(delay);
    await c.fire();
  }
  assert.deepEqual(c.sent, Array<string>(4).fill("Continue."));
  const later = new Date(
    Date.parse(c.resetAt) + (elapsed + 1) * 60000,
  ).toISOString();
  reject(later);
  assert.deepEqual(svc.requireChat(id).limitRecovery, {
    resetAt: later,
    autoResume: true,
    retries: 0,
  });
  c.advance();
  await c.fire();
  open.onEvent?.({
    ...base,
    type: "turn.ended",
    status: "completed",
    code: "success",
  });
  assert.equal(svc.requireChat(id).limitRecovery, undefined);
  assert.equal(c.timers.size, 0);
  await assert.rejects(
    svc.setChatRecovery(id, { resetAt: later, autoResume: true }),
    { code: "chat-not-limited" },
  );
});

test("an unanswered request refuses a change before checking the reset", async (t) => {
  const c = recoveryClock(t);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  open.onEvent?.({
    type: "request.opened",
    sessionId: open.sessionId,
    seq: 1,
    at: c.resetAt,
    requestId: "ask",
    toolName: "Bash",
    description: "check",
    input: {},
    suggestions: [],
    toolUseId: "tool",
  });
  await assert.rejects(
    svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true }),
    { code: "chat-request-pending" },
  );
  open.onEvent?.({
    type: "request.resolved",
    sessionId: open.sessionId,
    seq: 2,
    at: c.resetAt,
    requestId: "ask",
  });
});

test("Stop before automatic admission prevents delivery", async (t) => {
  const c = recoveryClock(t, true);
  const id = await newChat({
    state: "usage_limit_wait",
    limitRecovery: { resetAt: c.resetAt, autoResume: false },
  });
  await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  c.advance();
  const entered = gate();
  const release = gate();
  t.mock.method(
    svc.chatStreamTools,
    "sendInput",
    async (
      _target: unknown,
      text: string,
      _uploads: unknown,
      accepts: () => void,
    ) => {
      entered.open();
      await release.wait;
      accepts();
      c.sent.push(text);
      return "confirmed";
    },
  );
  const fire = c.fire();
  await entered.wait;
  assert.equal(svc.requireChat(id).limitRecovery?.autoResume, true);
  await svc.interruptChat(id);
  release.open();
  await fire;
  assert.deepEqual(c.sent, []);
});

test("a provider that cannot deliver Continue leaves Resume now available", async (t) => {
  const c = recoveryClock(t, true);
  const id = await newChat({ provider: "codex" });
  const open = await openLimitedStream(t, id, c.sent);
  const base = {
    type: "turn.ended",
    status: "failed",
    turnId: "turn",
    sessionId: open.sessionId,
    seq: 1,
    at: c.resetAt,
  } as const;
  open.onEvent?.({
    ...base,
    code: "limit",
    failure: {
      kind: "limit",
      code: "limit",
      retry: "at",
      message: "Limit",
      retryAt: c.resetAt,
    },
  });
  await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  c.advance();
  await c.fire();
  open.onEvent?.({
    ...base,
    code: "busy",
    undelivered: true,
    failure: { kind: "busy", code: "busy", retry: "now", message: "Busy" },
  });
  assert.deepEqual(svc.requireChat(id).limitRecovery, {
    resetAt: c.resetAt,
    autoResume: false,
  });
  assert.equal(svc.requireChat(id).state, "usage_limit_wait");
  assert.equal(c.timers.size, 0);
  const notice = svc.chatStreamStatus(id).notice ?? "";
  assert.match(notice, /could not resume.*try again/i);
  assert.doesNotMatch(notice, /busy|Claude/i);
});

for (const [withId, outcome, initiallyArmed, stop, continues] of [
  [false, "refused", true, false, 1],
  [true, "refused", true, false, 1],
  [false, "refused", false, true, 0],
  [false, "refused", true, true, 0],
  [true, "refused", true, true, 0],
  [true, "pump refusal", true, false, 1],
  [true, "pump refusal", false, false, 0],
  [true, "pump refusal", true, true, 0],
  [true, "accepted", true, false, 0],
  [false, "accepted", true, false, 0],
  [false, "accepted", false, false, 0],
  [false, "during Continue", true, false, 1],
  [true, "during Continue", true, false, 1],
  [false, "accepted during Continue", true, false, 1],
  [true, "accepted during Continue", true, false, 1],
  [false, "Stop during launch", true, true, 0],
] as const) {
  const label = [
    withId ? "with id" : "without id",
    outcome,
    initiallyArmed ? "armed" : "unarmed",
    stop ? "Stop" : "no Stop",
  ].join(", ");
  test("only a started turn consumes recovery, " + label, async (t) => {
    if (withId) useStoredQueue(t);
    const c = recoveryClock(t, true);
    const initial = { resetAt: c.resetAt, autoResume: false };
    const id = await newChat({
      state: "usage_limit_wait",
      limitRecovery: initial,
    });
    const delivered = gate();
    const provider = mockChatProvider(t, svc.requireChat(id), c.sent, () =>
      delivered.open(),
    );
    if (initiallyArmed)
      await svc.setChatRecovery(id, { ...initial, autoResume: true });
    c.advance();
    const entered = gate();
    const release = gate();
    if (outcome === "Stop during launch") {
      t.mock.method(svc.chatStreamTools, "prepareAccountDir", () => {
        entered.open();
        return release.wait;
      });
      const launch = c.fire();
      await entered.wait;
      try {
        await svc.interruptChat(id);
      } finally {
        release.open();
        await launch;
      }
      await c.fire();
      assert.deepEqual(svc.requireChat(id).limitRecovery, initial);
      assert.deepEqual(table.getChat(id)?.limitRecovery, initial);
      assert.equal(c.timers.size, 0);
      assert.equal(c.sent.length, continues);
      return;
    }
    if (outcome === "accepted during Continue") {
      await c.fire();
      const open = provider.mock.calls[0].arguments[0];
      const result = await svc.sendChatInput(
        id,
        "try",
        [],
        false,
        withId ? { id, delivery: "queue" } : {},
      );
      assert.equal(result, withId ? "waiting" : "queued");
      assert.deepEqual(c.sent, ["Continue."]);
      open.onLine?.("", {
        kind: "result",
        subtype: "success",
        isError: false,
        totalCostUsd: null,
        text: "",
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(c.sent, ["Continue.", "try"]);
      const resetAt = new Date(Date.parse(c.resetAt) + 60000).toISOString();
      open.onEvent?.({
        type: "turn.ended",
        sessionId: open.sessionId,
        seq: 2,
        at: c.resetAt,
        turnId: "turn",
        status: "failed",
        code: "limit",
        failure: {
          kind: "limit",
          code: "limit",
          retry: "at",
          message: "Limit",
          retryAt: resetAt,
        },
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const expected = { resetAt, autoResume: false };
      assert.deepEqual(svc.requireChat(id).limitRecovery, expected);
      assert.deepEqual(table.getChat(id)?.limitRecovery, expected);
      assert.equal(c.timers.size, 0);
      c.advance();
      await c.fire();
      assert.equal(
        c.sent.filter((text) => text === "Continue.").length,
        continues,
      );
      return;
    }
    const continuing = outcome === "during Continue";
    if (continuing) await c.fire();
    const refused = outcome === "refused" || continuing;
    if (refused) {
      t.mock.method(
        svc.chatStreamTools,
        "sendInput",
        async () => {
          entered.open();
          await release.wait;
          throw new Error("refused");
        },
        { times: 1 },
      );
    } else {
      t.mock.method(
        svc.chatStreamTools,
        "memoryCheck",
        async () => {
          entered.open();
          await release.wait;
          return outcome === "pump refusal"
            ? { ok: false, reason: "memory pressure" }
            : { ok: true };
        },
        { times: 1 },
      );
    }
    const send = svc.sendChatInput(
      id,
      "try",
      [],
      false,
      withId ? { id, delivery: "queue" } : {},
    );
    if (withId && !refused) {
      assert.equal(await send, "waiting");
      assert.equal(svc.chatStreamStatus(id).queued, 1);
    }
    await entered.wait;
    if (stop) await svc.interruptChat(id);
    await c.fire();
    const armed = initiallyArmed && !stop;
    const waiting = continuing ? undefined : { ...initial, autoResume: armed };
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(table.getChat(id)?.limitRecovery, waiting);
    assert.equal(c.timers.size, armed && !continuing ? 1 : 0);
    assert.deepEqual(c.sent, continuing ? ["Continue."] : []);
    release.open();
    if (refused) await assert.rejects(send, /refused/);
    else {
      await send;
      if (outcome === "accepted") await delivered.wait;
      else {
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(messageQueue().records?.find(id)?.state, "failed");
      }
    }
    if (continuing) {
      const open = provider.mock.calls[0].arguments[0];
      open.onLine?.("", {
        kind: "rate_limit",
        status: "rejected",
        resetAt: c.resetAt,
      });
      open.onLine?.("", {
        kind: "result",
        subtype: "error",
        isError: true,
        totalCostUsd: null,
        text: "",
      });
    }
    const expected = continuing
      ? {
          resetAt: new Date(Date.parse(c.resetAt) + 120000).toISOString(),
          autoResume: true,
          retries: 1,
        }
      : outcome === "accepted"
        ? undefined
        : waiting;
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(svc.requireChat(id).limitRecovery, expected);
    assert.deepEqual(table.getChat(id)?.limitRecovery, expected);
    assert.equal(c.timers.size, expected?.autoResume ? 1 : 0);
    await c.fire();
    await c.fire();
    assert.equal(
      c.sent.filter((text) => text === "Continue.").length,
      continues,
    );
    assert.equal(c.timers.size, continuing ? 1 : 0);
    assert.deepEqual(
      svc.requireChat(id).limitRecovery,
      !continuing && continues ? undefined : expected,
    );
    if (continuing) await svc.interruptChat(id);
  });
}

test("a failed move continuation leaves the scheduled reset armed", async (t) => {
  const c = recoveryClock(t);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  open.onLine?.("", {
    kind: "rate_limit",
    status: "rejected",
    resetAt: c.resetAt,
  });
  open.onLine?.("", {
    kind: "result",
    subtype: "error",
    isError: true,
    totalCostUsd: null,
    text: "",
  });
  const armed = { resetAt: c.resetAt, autoResume: true };
  await svc.setChatRecovery(id, armed);
  c.failSend(true);
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "moved");
  assert.deepEqual(svc.requireChat(id).limitRecovery, armed);
  assert.equal(c.timers.size, 1);
  c.failSend(false);
  c.advance();
  await c.fire();
  assert.deepEqual(c.sent, ["Continue.", "Continue."]);
});

test("exit after rejection before the result applies the queued pick", async (t) => {
  const c = recoveryClock(t);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  open.onLine?.("", {
    kind: "rate_limit",
    status: "rejected",
    resetAt: c.resetAt,
  });
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "queued");
  open.onExit?.({ code: 1, signal: null });
  assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "same");
  assert.equal(svc.requireChat(id).pendingClaudeAccountId, undefined);
  assert.equal(svc.requireChat(id).state, "usage_limit_wait");
  assert.deepEqual(c.sent, []);
});

test("an automatic Continue rejected before a child exit backs off once", async (t) => {
  const c = recoveryClock(t, true);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  const reject = () =>
    open.onLine?.("", {
      kind: "rate_limit",
      status: "rejected",
      resetAt: c.resetAt,
    });
  reject();
  open.onLine?.("", {
    kind: "result",
    subtype: "error",
    isError: true,
    totalCostUsd: null,
    text: "",
  });
  await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
  c.advance();
  await c.fire();
  assert.deepEqual(c.sent, ["Continue."]);
  reject();
  open.onExit?.({ code: 1, signal: null });
  assert.deepEqual(svc.requireChat(id).limitRecovery, {
    resetAt: new Date(Date.parse(c.resetAt) + 120000).toISOString(),
    autoResume: true,
    retries: 1,
  });
  assert.equal(c.timers.size, 1);
});

for (const immediate of [false, true]) {
  test(
    (immediate ? "Resume now" : "timer") +
      " explains a refusal without exposing provider details",
    async (t) => {
      const c = recoveryClock(t, true);
      const id = await newChat({
        provider: "codex",
        state: "usage_limit_wait",
        limitRecovery: { resetAt: c.resetAt, autoResume: false },
      });
      const logs: string[] = [];
      t.mock.method(console, "warn", (line: unknown) => {
        if (typeof line === "string" && line.includes("session-busy"))
          logs.push(line);
      });
      t.mock.method(svc.chatStreamTools, "sendInput", () =>
        Promise.reject(
          Object.assign(new Error("private detail"), { code: "session-busy" }),
        ),
      );
      if (immediate) c.advance();
      await svc.setChatRecovery(id, { resetAt: c.resetAt, autoResume: true });
      if (!immediate) c.advance();
      await c.fire();
      const notice = svc.chatStreamStatus(id).notice ?? "";
      assert.match(notice, /could not resume/i);
      assert.match(notice, /try again|resume now/i);
      assert.doesNotMatch(notice, /Claude|session-busy|private detail/i);
      assert.equal(logs.length, 1);
      assert.equal(c.timers.size, 0);
    },
  );
}

for (const armed of [false, true]) {
  test(
    "an account move after effort sends no Continue with auto-resume " +
      (armed ? "on" : "off"),
    async (t) => {
      const c = recoveryClock(t, true);
      const id = await newChat();
      const open = await openLimitedStream(t, id, c.sent);
      open.onLine?.("", {
        kind: "rate_limit",
        status: "rejected",
        resetAt: c.resetAt,
      });
      open.onLine?.("", {
        kind: "result",
        subtype: "error",
        isError: true,
        totalCostUsd: null,
        text: "",
      });
      const recovery = { resetAt: c.resetAt, autoResume: armed };
      if (armed) await svc.setChatRecovery(id, recovery);
      open.onEffort?.("/effort high", "high");
      open.onEvent?.({
        sessionId: open.sessionId,
        seq: 1,
        at: c.resetAt,
        turnId: "effort",
        type: "turn.ended",
        status: "completed",
        code: "success",
        settlesEffort: true,
      });
      assert.equal(svc.chatStreamStatus(id).alive, true);
      assert.equal(await svc.moveChatAccount(id, ACCOUNT_B), "moved");
      assert.deepEqual(c.sent, []);
      assert.deepEqual(svc.requireChat(id).limitRecovery, recovery);
      assert.deepEqual(table.getChat(id)?.limitRecovery, recovery);
      assert.equal(c.timers.size, armed ? 1 : 0);
      c.advance();
      await c.fire();
      await c.fire();
      assert.deepEqual(c.sent, armed ? ["Continue."] : []);
      assert.equal(c.timers.size, 0);
    },
  );
}

for (const dueDuringEffort of [false, true]) {
  test(
    "effort keeps the reset " +
      (dueDuringEffort ? "when due during the command" : "until the deadline"),
    async (t) => {
      const c = recoveryClock(t);
      const id = await newChat();
      const open = await openLimitedStream(t, id, c.sent);
      open.onLine?.("", {
        kind: "rate_limit",
        status: "rejected",
        resetAt: c.resetAt,
      });
      open.onLine?.("", {
        kind: "result",
        subtype: "error",
        isError: true,
        totalCostUsd: null,
        text: "",
      });
      const armed = { resetAt: c.resetAt, autoResume: true };
      await svc.setChatRecovery(id, armed);
      open.onEffort?.("/effort high", "high");
      assert.equal(svc.requireChat(id).state, "usage_limit_wait");
      assert.deepEqual(svc.requireChat(id).limitRecovery, armed);
      assert.equal(c.timers.size, 1);
      if (dueDuringEffort) {
        c.advance();
        await c.fire();
        assert.deepEqual(c.sent, []);
      }
      open.onEvent?.({
        sessionId: open.sessionId,
        seq: 1,
        at: c.resetAt,
        turnId: "effort",
        type: "turn.ended",
        status: "completed",
        code: "success",
        settlesEffort: true,
      });
      assert.equal(svc.requireChat(id).state, "usage_limit_wait");
      assert.deepEqual(svc.requireChat(id).limitRecovery, armed);
      assert.equal(c.timers.size, 1);
      if (!dueDuringEffort) c.advance();
      await c.fire();
      assert.deepEqual(c.sent, ["Continue."]);
    },
  );
}

test("exit after the limited result leaves the armed timer alone", async (t) => {
  const c = recoveryClock(t);
  const id = await newChat();
  const open = await openLimitedStream(t, id, c.sent);
  open.onLine?.("", {
    kind: "rate_limit",
    status: "rejected",
    resetAt: c.resetAt,
  });
  open.onLine?.("", {
    kind: "result",
    subtype: "error",
    isError: true,
    totalCostUsd: null,
    text: "",
  });
  const armed = { resetAt: c.resetAt, autoResume: true };
  await svc.setChatRecovery(id, armed);
  const [timer] = c.timers;
  assert.ok(timer);
  open.onExit?.({ code: 1, signal: null });
  assert.deepEqual(svc.requireChat(id).limitRecovery, armed);
  assert.ok(c.timers.has(timer));
  c.advance();
  await c.fire();
  assert.deepEqual(c.sent, ["Continue."]);
});

test("a chat keeps its opening notice after the thread arrives and removes both logs on delete", async (t) => {
  const provider = svc.chatStreamTools.lookupProvider("codex");
  t.mock.method(provider, "stop", () => Promise.resolve(), {});
  const id = await newChat({ provider: "codex" });
  const row = {
    ...svc.requireChat(id),
    id: "12345678-1234-4234-8234-123456789abc",
  };
  await svc.insertChat(row, "Moved");
  const read = () => svc.chatTranscriptPage(row.id, { limit: 10 });
  assert.equal((await read()).events[0]?.type, "notice");
  await svc.insertChat({ ...row, claudeSessionId: SID });
  const dir = path.join(env.dispatchDir, "codex-events");
  const file = path.join(dir, SID + ".jsonl");
  fs.writeFileSync(
    file,
    JSON.stringify({
      n: 1,
      at: row.createdAt,
      chat: { op: "new", id: "first", type: "user", text: "hello" },
    }) + "\n",
  );
  assert.deepEqual(
    (await read()).events.map((e) => e.type),
    ["notice", "user"],
  );
  const explicit = await svc.chatTranscriptPage(id, { limit: 10 });
  assert.equal(explicit.events.length, 0);
  await svc.removeChat(row.id);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(path.join(dir, row.id + ".jsonl")), false);
});

test("a chat started on Codex at the Claude limit resumes only on Codex", async (t) => {
  const { createChat } = await import("./chats.service.js");
  useStoredQueue(t);
  const c = recoveryClock(t, true);
  const codex = svc.chatStreamTools.lookupProvider("codex");
  t.mock.method(svc.chatStreamTools, "candidates", () =>
    Promise.resolve([
      { id: "a", state: "limited", limitedUntil: c.resetAt, buckets: [] },
    ]),
  );
  t.mock.method(codex, "detect", () =>
    Promise.resolve({ state: "ready", version: null, tested: true }),
  );
  t.mock.method(codex.account, "usage", () =>
    Promise.resolve({ atLimit: false, ordinaryUsageAllowed: true }),
  );
  const claudeLaunch = t.mock.method(svc.chatStreamTools, "resolveClaude", () =>
    Promise.resolve(null),
  );
  const delivered = gate();
  const provider = mockChatProvider(t, { provider: "codex" }, c.sent, () =>
    delivered.open(),
  );
  const chat = await createChat({ permissionMode: "ask", text: "hello" });
  made.push(chat.id);
  assert.equal(chat.provider, "codex");
  await delivered.wait;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(c.timers.size, 0);
  const open = provider.mock.calls[0].arguments[0];
  open.onEvent?.({
    type: "turn.ended",
    sessionId: open.sessionId,
    turnId: "turn",
    seq: 1,
    at: c.resetAt,
    status: "failed",
    code: "limit",
    failure: {
      kind: "limit",
      code: "limit",
      message: "Limit",
      retry: "at",
      retryAt: c.resetAt,
    },
  });
  await svc.setChatRecovery(chat.id, { resetAt: c.resetAt, autoResume: true });
  open.onExit?.({ code: 0, signal: null });
  c.advance();
  await c.fire();
  await c.fire();
  assert.equal(claudeLaunch.mock.callCount(), 0);
  assert.equal(provider.mock.callCount(), 2);
  assert.deepEqual(c.sent, ["Continue."]);
  assert.equal(c.timers.size, 0);
});
