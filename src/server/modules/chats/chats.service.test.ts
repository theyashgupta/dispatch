import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CHAT_FOLDER_UNTRUSTED,
  CHAT_FOLDER_UNTRUSTED_REASON,
  chatCapRefusal,
} from "../../../shared/chats.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { TRANSCRIPT_PAGE_MAX } from "../../../shared/transcript-events.js";
import type { Board, BoardKey, Card } from "../../../shared/types.js";
import type { BucketedCandidate } from "../../services/domain/account-selection.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeBoardRepository, fakeChatTable } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
const { CLAUDE_HOME_DIR, DISPATCH_DIR, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
const { projectsDirOf } = await import("../providers/index.js");
const stream = await import("../../services/orchestration/stream-session.js");
const streamSvc = await import("./chat-stream.service.js");
const svc = await import("./chats.service.js");
const accounts =
  await import("../../services/orchestration/claude-accounts.js");

const table = fakeChatTable();
const boardRepos: string[] = [];
const cards = new Map<string, Card>();
let failChatWrites = false;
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
setBoardRepository(
  fakeBoardRepository({
    ...table,
    messageQueue,
    putChat: (row) =>
      failChatWrites
        ? Promise.reject(new Error("disk full"))
        : table.putChat(row),
    deleteChat: (id) => table.deleteChat(id),
    listBoards: () => [],
    getWorkspaceFolders: () => ({ folders: boardRepos, lastUsed: null }),
    getCard: (id) => cards.get(id),
    getBoard: (key) =>
      key === DEFAULT_BOARD_KEY
        ? ({ key, archived: false } as Board)
        : undefined,
    createLocalCard: (boardKey, title, description) => {
      const card = {
        id: `local-${cards.size + 1}`,
        boardKey,
        title,
        description,
      } as Card;
      cards.set(card.id, card);
      return Promise.resolve(card);
    },
  }),
);
const claude = writeFakeClaudeStreamBin(env.binDir);
const scenarioFile = path.join(env.root, "scenario.json");
process.env.FAKE_CLAUDE_STREAM_SCENARIO = scenarioFile;
fs.writeFileSync(
  scenarioFile,
  JSON.stringify({ turns: [[{ type: "wait" }], [{ type: "wait" }]] }),
);
Object.assign(streamSvc.chatStreamTools, {
  resolveClaude: () => Promise.resolve(claude),
  resolveAccount: (id: string) => Promise.resolve({ id }),
  claudeTrusts: () => Promise.resolve(true),
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: () => Promise.resolve({ ok: true }),
});
setOrchestrationConfig({ linearApiKey: "", chatProcessCap: 1 });
const stopChats = await streamSvc.startChats();

afterEach(async () => {
  await Promise.all(
    [...table.rows.keys()].map((id) =>
      stream.stopStream(streamSvc.chatKey(id)),
    ),
  );
});
after(() => {
  stopChats();
  env.cleanup();
});

test("a chat with no folder gets its own scratch folder, a title and a running first turn", async () => {
  const chat = await svc.createChat({
    permissionMode: "ask",
    text: "Plan the trip\nwith details",
  });
  assert.equal(table.getChat(chat.id)?.provider, "claude");
  assert.equal(chat.title, "Plan the trip");
  assert.equal(chat.scratch, true);
  assert.equal(chat.permissionMode, "ask");
  assert.equal(
    chat.folder,
    fs.realpathSync(path.join(DISPATCH_DIR, "chats", chat.id)),
  );
  assert.equal(fs.statSync(chat.folder).isDirectory(), true);
  await waitFor(
    () =>
      Promise.resolve(streamSvc.chatStreamStatus(chat.id).turn === "running"),
    5_000,
    "first turn",
  );
  assert.equal(svc.getChat(chat.id).state, "working");
});

test("a picked folder is stored as its real path and is not a scratch folder", async () => {
  const real = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "pick-")));
  const link = path.join(env.root, "link-to-pick");
  fs.symlinkSync(real, link);
  const chat = await svc.createChat({
    folder: link,
    permissionMode: "skip",
    text: "hi",
  });
  assert.equal(chat.folder, real);
  assert.equal(chat.scratch, false);
});

test("a missing folder, a file or a relative path is refused before a record exists", async () => {
  const file = path.join(env.root, "a-file");
  fs.writeFileSync(file, "");
  const before = table.writes.length;
  for (const folder of [path.join(env.root, "nope"), file, "relative/dir"]) {
    await assert.rejects(
      svc.createChat({ folder, permissionMode: "ask", text: "hi" }),
      { name: "ValidationError", code: "invalid-folder" },
    );
  }
  assert.equal(table.writes.length, before);
});

test("an invalid folder is refused before the command check reads it", async () => {
  await assert.rejects(
    svc.createChat({
      folder: "relative/dir",
      permissionMode: "ask",
      text: "/nosuch",
    }),
    { name: "ValidationError", code: "invalid-folder" },
  );
});

test("an untrusted folder gives the trust error before the command check scans it", async (t) => {
  t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", () =>
    Promise.resolve(false),
  );
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "cmd-")));
  await assert.rejects(
    svc.createChat({ folder: dir, permissionMode: "ask", text: "/nosuch" }),
    { name: "ConflictError", code: CHAT_FOLDER_UNTRUSTED },
  );
});

test("a picked folder that Claude does not trust and no board has is refused with its real path, unless confirmed", async (t) => {
  t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", () =>
    Promise.resolve(false),
  );
  const real = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "new-")));
  const link = path.join(env.root, "link-to-new");
  fs.symlinkSync(real, link);
  const before = table.writes.length;
  await assert.rejects(
    svc.createChat({ folder: link, permissionMode: "ask", text: "hi" }),
    {
      name: "ConflictError",
      code: CHAT_FOLDER_UNTRUSTED,
      details: {
        folder: real,
        reason: CHAT_FOLDER_UNTRUSTED_REASON,
        message: CHAT_FOLDER_UNTRUSTED_REASON,
      },
    },
  );
  assert.equal(table.writes.length, before);
  const chat = await svc.createChat({
    folder: link,
    trustFolder: true,
    permissionMode: "ask",
    text: "hi",
  });
  assert.equal(chat.folder, real);
});

test("a picked folder that Claude trusts already starts with no question", async (t) => {
  const asked: string[] = [];
  t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", (f: string) => {
    asked.push(f);
    return Promise.resolve(true);
  });
  const real = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "known-")));
  const chat = await svc.createChat({
    folder: real,
    permissionMode: "ask",
    text: "hi",
  });
  assert.equal(chat.folder, real);
  assert.deepEqual(asked, [real]);
});

test("a picked folder that is a board repository starts with no question, matched on its real path", async (t) => {
  t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", () =>
    Promise.resolve(false),
  );
  const real = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "repo-")));
  const stored = path.join(env.root, "stored-link");
  fs.symlinkSync(real, stored);
  boardRepos.push(stored);
  try {
    const chat = await svc.createChat({
      folder: real,
      permissionMode: "ask",
      text: "hi",
    });
    assert.equal(chat.folder, real);
    await assert.rejects(
      svc.createChat({
        folder: fs.mkdtempSync(path.join(env.root, "repo-")),
        permissionMode: "ask",
        text: "hi",
      }),
      { code: CHAT_FOLDER_UNTRUSTED },
    );
  } finally {
    boardRepos.length = 0;
  }
});

test("the root folder, or a link to it, is refused with its own reason before a record exists", async () => {
  const link = path.join(env.root, "link-to-root");
  fs.symlinkSync("/", link);
  const before = table.writes.length;
  const reason =
    "A chat cannot run in the root folder of the disk. Pick a project folder.";
  for (const folder of ["/", link]) {
    await assert.rejects(
      svc.createChat({ folder, permissionMode: "ask", text: "hi" }),
      {
        name: "ValidationError",
        code: "invalid-folder",
        details: { reason, message: reason },
      },
    );
  }
  assert.equal(table.writes.length, before);
});

test("a first message with a broken attachment is refused before a record exists", async () => {
  const before = table.writes.length;
  await assert.rejects(
    svc.createChat({
      permissionMode: "ask",
      text: "see the file",
      attachments: [{ name: "a.bin", data: "AAECAw==" }],
    }),
    { code: "invalid-attachment" },
  );
  assert.equal(table.writes.length, before);
});

test("a create refused at the cap leaves no record and no scratch folder", async () => {
  const first = await svc.createChat({ permissionMode: "ask", text: "one" });
  await waitFor(
    () =>
      Promise.resolve(streamSvc.chatStreamStatus(first.id).turn === "running"),
    5_000,
    "first chat works",
  );
  const rows = table.rows.size;
  const dirs = fs.readdirSync(path.join(DISPATCH_DIR, "chats")).length;
  await assert.rejects(svc.createChat({ permissionMode: "ask", text: "two" }), {
    code: "chat-cap-reached",
    details: { reason: chatCapRefusal(1), message: chatCapRefusal(1) },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(table.rows.size, rows);
  assert.equal(fs.readdirSync(path.join(DISPATCH_DIR, "chats")).length, dirs);
});

test("a failed first launch keeps the chat with the error and the text, and the next send launches again", async () => {
  const resolveClaude = streamSvc.chatStreamTools.resolveClaude;
  streamSvc.chatStreamTools.resolveClaude = () => Promise.resolve(null);
  const chat = await svc.createChat({
    permissionMode: "ask",
    text: "Fix the bug",
  });
  const first = await failedRow(chat.id);
  assert.equal(first?.text, "Fix the bug");
  assert.equal(first?.reason, "claude-missing");
  assert.equal(streamSvc.chatStreamStatus(chat.id).alive, false);
  assert.ok(svc.listChats().some((c) => c.id === chat.id));
  assert.equal(streamSvc.chatStreamStatus(chat.id).unsent, null);

  await assert
    .rejects(streamSvc.sendChatInput(chat.id, "Fix the bug now", []), {
      name: "ConflictError",
      code: "claude-missing",
      details: {
        reason: "Claude Code is not installed or not on PATH",
        message: "Claude Code is not installed or not on PATH",
      },
    })
    .finally(() => {
      streamSvc.chatStreamTools.resolveClaude = resolveClaude;
    });
  assert.equal((await failedRow(chat.id))?.text, "Fix the bug");

  await streamSvc.sendChatInput(chat.id, "Fix the bug", []);
  await waitFor(
    () =>
      Promise.resolve(streamSvc.chatStreamStatus(chat.id).turn === "running"),
    5_000,
    "retried turn",
  );
  const status = streamSvc.chatStreamStatus(chat.id);
  assert.equal(status.unsent, null);
  assert.equal(status.notice, null);
});

const exitAtOnce = path.join(env.binDir, "claude-exit-1");
fs.writeFileSync(exitAtOnce, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
for (const [cause, bin, reason] of [
  [
    "a spawn error",
    path.join(env.root, "no-such-claude"),
    "Claude could not start",
  ],
  ["a launcher that exits 1 at once", exitAtOnce, "Claude exited (code 1)"],
] as const) {
  test(`${cause} on the first send keeps the text and the reason, and the next send launches again`, async (t) => {
    t.mock.method(console, "warn", () => undefined);
    const resolveClaude = streamSvc.chatStreamTools.resolveClaude;
    streamSvc.chatStreamTools.resolveClaude = () => Promise.resolve(bin);
    let id = "";
    try {
      id = (await svc.createChat({ permissionMode: "ask", text: "Fix it" })).id;
      assert.equal((await failedRow(id))?.text, "Fix it");
    } finally {
      streamSvc.chatStreamTools.resolveClaude = resolveClaude;
    }
    const failed = streamSvc.chatStreamStatus(id);
    assert.equal(failed.alive, false);
    assert.equal(failed.unsent, null);
    assert.ok(failed.notice?.includes(reason));

    await streamSvc.sendChatInput(id, "Fix it", []);
    await waitFor(
      () => Promise.resolve(streamSvc.chatStreamStatus(id).turn === "running"),
      5_000,
      "retried turn",
    );
    const status = streamSvc.chatStreamStatus(id);
    assert.equal(status.unsent, null);
    assert.equal(status.notice, null);
  });
}

test("the list has the newest message first, and an unknown chat is a 404", () => {
  const list = svc.listChats();
  assert.ok(list.length >= 3);
  const times = list.map((c) => c.lastMessageAt);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.throws(() => svc.getChat("00000000-0000-4000-8000-000000000000"), {
    name: "NotFoundError",
    code: "unknown-chat",
  });
});

async function runningChatWithTranscript(
  folder?: string,
): Promise<{ id: string; transcript: string }> {
  const chat = await svc.createChat({
    ...(folder === undefined ? {} : { folder }),
    permissionMode: "ask",
    text: "Delete me later",
  });
  await waitFor(
    () =>
      Promise.resolve(
        streamSvc.chatStreamStatus(chat.id).turn === "running" &&
          streamSvc.chatRecord(chat.id)?.claudeSessionId !== undefined,
      ),
    5_000,
    "running turn with a session id",
  );
  const sid = streamSvc.chatRecord(chat.id)?.claudeSessionId ?? "";
  const dir = projectsDirOf(CLAUDE_HOME_DIR, chat.folder);
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(transcript, "{}\n");
  return { id: chat.id, transcript };
}

test("a delete of a running scratch chat stops the process first, then removes the record and the scratch folder", async (t) => {
  const { id } = await runningChatWithTranscript();
  const folder = svc.getChat(id).folder;
  fs.writeFileSync(path.join(folder, "notes.md"), "x");
  const seen: { rowAtStop: boolean; writesAtStop: number }[] = [];
  const realStop = streamSvc.chatStreamTools.stopStream;
  let lateWrite: Promise<string> = Promise.resolve("not called");
  t.mock.method(streamSvc.chatStreamTools, "stopStream", (key: string) => {
    seen.push({
      rowAtStop: table.rows.has(id),
      writesAtStop: table.writes.length,
    });
    return realStop(key).then(() => {
      setImmediate(() => {
        lateWrite = streamSvc
          .changeChat(id, (c) => {
            c.title = "late write from another tab";
          })
          .then(
            () => "written",
            (err: { code?: string }) => err.code ?? "error",
          );
      });
    });
  });
  await svc.deleteChat(id);
  assert.deepEqual(
    seen.map((s) => s.rowAtStop),
    [true],
  );
  assert.equal(stream.streamStatus(id, streamSvc.chatKey(id)).alive, false);
  assert.equal(await lateWrite, "unknown-chat");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(table.rows.has(id), false);
  assert.equal(
    table.writes.slice(seen[0]?.writesAtStop).some((w) => w.id === id),
    false,
    "no write of the chat after its stop began",
  );
  assert.equal(fs.existsSync(folder), false);
  assert.throws(() => svc.getChat(id), { code: "unknown-chat" });
  assert.equal(
    svc.listChats().some((c) => c.id === id),
    false,
  );
});

test("a delete whose stop leaves the process alive fails, keeps the row and the scratch folder, and a retry deletes", async (t) => {
  const { id } = await runningChatWithTranscript();
  const folder = svc.getChat(id).folder;
  const stop = t.mock.method(streamSvc.chatStreamTools, "stopStream", () =>
    Promise.reject(new Error("stuck")),
  );
  await assert.rejects(svc.deleteChat(id), {
    status: 500,
    code: "chat-delete-failed",
  });
  assert.equal(table.rows.has(id), true);
  assert.equal(fs.existsSync(folder), true);
  assert.equal(svc.getChat(id).id, id);
  stop.mock.restore();
  await svc.deleteChat(id);
  assert.equal(table.rows.has(id), false);
  assert.equal(fs.existsSync(folder), false);
});

test("a delete whose row write fails keeps the scratch folder and the chat, and a retry deletes", async (t) => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "x" });
  await stream.stopStream(streamSvc.chatKey(chat.id));
  const write = t.mock.method(table, "deleteChat", () =>
    Promise.reject(new Error("disk full")),
  );
  await assert.rejects(svc.deleteChat(chat.id), /disk full/);
  assert.equal(fs.existsSync(chat.folder), true);
  assert.equal(table.rows.has(chat.id), true);
  assert.equal(svc.getChat(chat.id).id, chat.id);
  write.mock.restore();
  await svc.deleteChat(chat.id);
  assert.equal(table.rows.has(chat.id), false);
  assert.equal(fs.existsSync(chat.folder), false);
});

test("a send to a deleted chat is a 404 and starts nothing", async () => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "x" });
  await svc.deleteChat(chat.id);
  await assert.rejects(streamSvc.sendChatInput(chat.id, "again", []), {
    code: "unknown-chat",
  });
  assert.equal(stream.streamLaunching(streamSvc.chatKey(chat.id)), false);
  await assert.rejects(svc.deleteChat(chat.id), { code: "unknown-chat" });
});

test("a delete of a chat in a picked folder keeps the folder and each file in it", async () => {
  const picked = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "keep-")));
  fs.writeFileSync(path.join(picked, "main.ts"), "code");
  const { id } = await runningChatWithTranscript(picked);
  await svc.deleteChat(id);
  assert.equal(fs.readFileSync(path.join(picked, "main.ts"), "utf8"), "code");
  assert.equal(table.rows.has(id), false);
});

test("a delete keeps the Claude conversation file, so the CLI can still resume it", async () => {
  const { id, transcript } = await runningChatWithTranscript();
  assert.ok(transcript.startsWith(env.root));
  await svc.deleteChat(id);
  assert.equal(table.rows.has(id), false);
  assert.equal(fs.readFileSync(transcript, "utf8"), "{}\n");
});

function idleRow(id: string, folder: string, scratch: boolean): void {
  table.rows.set(id, {
    id,
    title: "Idle",
    folder,
    scratch,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    lastMessageAt: "2026-12-01T00:00:00.000Z",
  });
}

function scratchOf(id: string): string {
  const dir = path.join(DISPATCH_DIR, "chats", id);
  fs.mkdirSync(dir, { recursive: true });
  return fs.realpathSync(dir);
}

test("the scratch file count counts each file in the scratch folder and is null for a folder that a delete keeps", async () => {
  const empty = "5d2a8b63-1c9f-4e4b-8f7a-3b8c6d9e2f14";
  idleRow(empty, scratchOf(empty), true);
  assert.equal(await svc.chatScratchFiles(empty), 0);
  const full = "6e3b9c74-2d0a-4f5c-9a8b-4c9d7e0f3a25";
  const fullDir = scratchOf(full);
  idleRow(full, fullDir, true);
  fs.mkdirSync(path.join(fullDir, "sub", "deep"), { recursive: true });
  fs.writeFileSync(path.join(fullDir, "a.md"), "a");
  fs.writeFileSync(path.join(fullDir, "sub", "b.md"), "b");
  fs.writeFileSync(path.join(fullDir, "sub", "deep", "c.md"), "c");
  assert.equal(await svc.chatScratchFiles(full), 3);
  const picked = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "cnt-")));
  fs.writeFileSync(path.join(picked, "main.ts"), "code");
  const pickedId = "7f4c0d85-3e1b-4a6d-8b9c-5d0e8f1a4b36";
  idleRow(pickedId, picked, false);
  assert.equal(await svc.chatScratchFiles(pickedId), null);
  const odd = "4c1f7a52-0b8e-4d3a-9e6f-2a7b5c8d1e03";
  idleRow(odd, picked, true);
  assert.equal(await svc.chatScratchFiles(odd), null);
  await assert.rejects(
    svc.chatScratchFiles("00000000-0000-4000-8000-000000000000"),
    { code: "unknown-chat" },
  );
  for (const id of [empty, full, pickedId, odd]) await svc.deleteChat(id);
  assert.equal(fs.readFileSync(path.join(picked, "main.ts"), "utf8"), "code");
});

test("a delete keeps a folder that the record marks as scratch but that is not the scratch folder of the chat", async () => {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "other-")));
  const id = "9b4e28ba-2fa1-4d2b-8f5c-3c1b6a9e0d19";
  table.rows.set(id, {
    id,
    title: "Odd",
    folder: other,
    scratch: true,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    lastMessageAt: "2026-12-01T00:00:00.000Z",
  });
  await svc.deleteChat(id);
  assert.equal(fs.statSync(other).isDirectory(), true);
  assert.equal(table.rows.has(id), false);
});

test("a link in the place of the scratch folder is not counted and a delete keeps the folder it points to", async () => {
  const target = fs.realpathSync(fs.mkdtempSync(path.join(env.root, "lnk-")));
  fs.writeFileSync(path.join(target, "keep.md"), "keep");
  const id = "3a9d6e41-8c2b-4f7e-9d1a-6b4c2e8f0a57";
  const link = path.join(DISPATCH_DIR, "chats", id);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, "dir");
  idleRow(id, path.join(fs.realpathSync(path.dirname(link)), id), true);
  assert.equal(await svc.chatScratchFiles(id), null);
  await svc.deleteChat(id);
  assert.equal(table.rows.has(id), false);
  assert.equal(fs.readFileSync(path.join(target, "keep.md"), "utf8"), "keep");
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  const gone = "2b8c5d30-7a1f-4e6d-8c09-5a3b1d7e9f46";
  idleRow(gone, path.join(fs.realpathSync(path.dirname(link)), gone), true);
  assert.equal(await svc.chatScratchFiles(gone), 0);
  await svc.deleteChat(gone);
});

test("a rename trims the title, a same-title rename changes nothing in the order, and a bad title is refused", async () => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "Old" });
  const order = () => svc.listChats().map((c) => c.id);
  assert.equal(
    (await svc.updateChat(chat.id, { title: "  New name " })).title,
    "New name",
  );
  const before = order();
  assert.equal(
    (await svc.updateChat(chat.id, { title: "New name" })).title,
    "New name",
  );
  assert.deepEqual(order(), before);
  for (const title of ["", "  ", "two\nlines", "a".repeat(81)]) {
    await assert.rejects(svc.updateChat(chat.id, { title }), {
      name: "ValidationError",
      code: "invalid-title",
    });
  }
  assert.equal(svc.getChat(chat.id).title, "New name");
  assert.equal(
    (await svc.updateChat(chat.id, { title: "a".repeat(80) })).title.length,
    80,
  );
  await assert.rejects(
    svc.updateChat("00000000-0000-4000-8000-000000000000", { pinned: true }),
    { code: "unknown-chat" },
  );
});

test("pinned chats list first by newest pin, a repeat pin keeps its place, a message does not move a pin, and unpin goes back to date order", async (t) => {
  const a = await svc.createChat({ permissionMode: "ask", text: "Pin A" });
  await stream.stopStream(streamSvc.chatKey(a.id));
  const b = await svc.createChat({ permissionMode: "ask", text: "Pin B" });
  let clock = Date.parse("2030-01-01T00:00:00.000Z");
  t.mock.method(streamSvc.chatStreamTools, "now", () => (clock += 1_000));
  await svc.updateChat(a.id, { pinned: true });
  await svc.updateChat(b.id, { pinned: true });
  const top = () =>
    svc
      .listChats()
      .slice(0, 2)
      .map((c) => c.id);
  assert.deepEqual(top(), [b.id, a.id]);
  const pinTime = svc.listChats()[1]?.pinnedAt;
  await svc.updateChat(a.id, { pinned: true });
  assert.equal(svc.listChats()[1]?.pinnedAt, pinTime);
  assert.deepEqual(top(), [b.id, a.id]);
  await streamSvc.changeChat(a.id, (c) => {
    c.lastMessageAt = "2031-01-01T00:00:00.000Z";
  });
  assert.deepEqual(top(), [b.id, a.id]);
  const unpinned = await svc.updateChat(b.id, { pinned: false });
  assert.equal(unpinned.pinnedAt, undefined);
  assert.equal(svc.listChats()[0]?.id, a.id);
  assert.equal(svc.listChats()[1]?.pinnedAt, undefined);
});

const PICKED = "e5555555-5555-4555-8555-555555555555";
const PICKED_EMAIL = "picked-person@example.com";
await accounts.upsertAccount({
  id: PICKED,
  email: PICKED_EMAIL,
  orgId: "org",
  orgName: "Org",
  subscriptionType: "max",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});
fs.mkdirSync(accounts.accountDir(PICKED), { recursive: true });

test("a create with a picked account pins the chat and checks the folder trust on that account", async (t) => {
  const trustedOn: (string | undefined)[] = [];
  t.mock.method(
    streamSvc.chatStreamTools,
    "claudeTrusts",
    (_f: string, a?: string) => {
      trustedOn.push(a);
      return Promise.resolve(true);
    },
  );
  const folder = fs.mkdtempSync(path.join(env.root, "picked-"));
  const chat = await svc.createChat({
    permissionMode: "ask",
    text: "hi",
    folder,
    accountId: PICKED,
  });
  assert.equal(chat.accountPinned, true);
  assert.equal(chat.claudeAccountId, PICKED);
  assert.equal(table.rows.get(chat.id)?.pickedAccountId, PICKED);
  assert.deepEqual(trustedOn, [PICKED]);
});

test("a create with no pick stores no account and reads as not pinned", async () => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "hi" });
  assert.equal(chat.accountPinned, false);
  assert.equal(table.rows.get(chat.id)?.pickedAccountId, undefined);
});

test("a create with an account Dispatch does not know is refused before a record exists", async () => {
  const before = table.rows.size;
  await assert.rejects(
    svc.createChat({
      permissionMode: "ask",
      text: "hi",
      accountId: "f6666666-6666-4666-8666-666666666666",
    }),
    { code: "account-unknown" },
  );
  assert.equal(table.rows.size, before);
});

test("a create with a signed-out account is refused with its name before a record exists", async () => {
  const chainState =
    await import("../../services/orchestration/account-chain-state.js");
  await chainState.writeChainState({
    ...chainState.emptyChainState(),
    accounts: {
      [PICKED]: { state: "needs-login", buckets: [], limitedUntil: null },
    },
  });
  const before = table.rows.size;
  try {
    await assert.rejects(
      svc.createChat({ permissionMode: "ask", text: "hi", accountId: PICKED }),
      (err: Error & { code?: string; details?: { message?: string } }) => {
        const sentence = err.details?.message ?? "";
        const tail =
          " is signed out. Sign in again in Settings, Accounts, or pick another account.";
        return (
          err.code === "account-signed-out" &&
          sentence.endsWith(tail) &&
          sentence.length > tail.length &&
          !sentence.includes(PICKED_EMAIL)
        );
      },
    );
    assert.equal(table.rows.size, before);
  } finally {
    await chainState.writeChainState(chainState.emptyChainState());
  }
});

test("the chat list and the chat detail hold no email and the list holds no account field", async () => {
  const chat = await svc.createChat({
    permissionMode: "ask",
    text: "hi",
    accountId: PICKED,
  });
  const list = JSON.stringify(svc.listChats());
  const detail = JSON.stringify(svc.getChat(chat.id));
  for (const body of [list, detail]) {
    assert.equal(body.includes(PICKED_EMAIL), false);
    assert.equal(body.includes("@"), false);
  }
  assert.equal(list.includes("ccount"), false);
});

test("a chat made from a card keeps the card, two tickets both list, and a deleted card drops out of the links", async () => {
  cards.set("local-from", {
    id: "local-from",
    boardKey: DEFAULT_BOARD_KEY,
    title: "Source",
  } as Card);
  const rows = table.rows.size;
  await assert.rejects(
    svc.createChat({ permissionMode: "ask", text: "x", fromCardId: "nope" }),
    { name: "ValidationError", code: "unknown-card" },
  );
  assert.equal(table.rows.size, rows);

  const chat = await svc.createChat({
    permissionMode: "ask",
    text: "From a card",
    fromCardId: "local-from",
  });
  assert.equal(chat.fromCardId, "local-from");
  const ticket = (title: string, link: boolean) =>
    svc.makeChatTicket(chat.id, {
      board: DEFAULT_BOARD_KEY,
      title,
      description: "Body",
      link,
    });
  const one = await ticket("One", true);
  const two = await ticket("Two", false);
  assert.notEqual(one.cardId, two.cardId);
  assert.equal(one.board, DEFAULT_BOARD_KEY);
  assert.equal(
    cards.get(one.cardId)?.description,
    'Body\n\nFrom the Dispatch chat "From a card".',
  );
  assert.equal(cards.get(two.cardId)?.description, "Body");

  const ids = [one.cardId, two.cardId];
  assert.deepEqual(svc.getChat(chat.id).ticketIds, ids);
  assert.deepEqual(
    svc.listChats().find((c) => c.id === chat.id)?.ticketIds,
    ids,
  );
  assert.deepEqual(table.rows.get(chat.id)?.ticketIds, ids);
  const link = (cardId: string, title: string, kind: "from" | "ticket") => ({
    cardId,
    board: DEFAULT_BOARD_KEY,
    title,
    kind,
  });
  assert.deepEqual(svc.getChat(chat.id).links, [
    link("local-from", "Source", "from"),
    link(one.cardId, "One", "ticket"),
    link(two.cardId, "Two", "ticket"),
  ]);

  cards.delete(one.cardId);
  cards.delete("local-from");
  assert.deepEqual(svc.getChat(chat.id).links, [
    link(two.cardId, "Two", "ticket"),
  ]);
  assert.deepEqual(svc.getChat(chat.id).ticketIds, ids);

  await assert.rejects(
    svc.makeChatTicket(chat.id, {
      board: "NOPE" as BoardKey,
      title: "T",
      description: "B",
      link: false,
    }),
    { name: "ValidationError", code: "unknown-board" },
  );
});

test("a made ticket answers its card when the chat write after it fails, so a retry makes no second card", async (t) => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "Keep" });
  await waitFor(
    () =>
      Promise.resolve(streamSvc.chatStreamStatus(chat.id).turn === "running"),
    5000,
    "first turn",
  );
  const warn = t.mock.method(console, "warn", () => {});
  const before = cards.size;
  failChatWrites = true;
  try {
    const made = await svc.makeChatTicket(chat.id, {
      board: DEFAULT_BOARD_KEY,
      title: "Saved",
      description: "Body",
      link: false,
    });
    assert.equal(cards.size, before + 1);
    assert.equal(cards.get(made.cardId)?.title, "Saved");
    assert.equal(made.board, DEFAULT_BOARD_KEY);
  } finally {
    failChatWrites = false;
  }
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(String(warn.mock.calls[0]?.arguments[0]), /disk full/);
});

test("the ticket draft of a chat longer than one page reads the first message and the last answer, and an unknown chat is a 404", async () => {
  const { id, transcript } = await runningChatWithTranscript();
  const line = (n: number, type: "user" | "assistant", content: unknown) =>
    JSON.stringify({
      parentUuid: null,
      isSidechain: false,
      type,
      uuid: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      timestamp: new Date(Date.UTC(2026, 11, 1) + n * 1_000).toISOString(),
      sessionId: "00000000-0000-4000-8000-000000000000",
      message: { role: type, content },
    });
  const steps = Array.from({ length: TRANSCRIPT_PAGE_MAX + 100 }, (_, i) =>
    line(i + 2, "assistant", [{ type: "text", text: `Step ${i}` }]),
  );
  fs.writeFileSync(
    transcript,
    [
      line(1, "user", "Find the bug"),
      ...steps,
      line(steps.length + 2, "assistant", [
        { type: "text", text: "The bug is in auth." },
      ]),
    ].join("\n") + "\n",
  );
  const chat = svc.getChat(id);
  assert.deepEqual(await svc.chatTicketDraft(id), {
    title: chat.title,
    description: `Find the bug\n\nLast answer from Claude:\nThe bug is in auth.\n\nFolder: ${chat.folder}`,
  });
  await assert.rejects(
    svc.chatTicketDraft("00000000-0000-4000-8000-000000000000"),
    { name: "NotFoundError", code: "unknown-chat" },
  );
});

test("a chat with no card links answers an empty link list and no link fields", async () => {
  const chat = await svc.createChat({ permissionMode: "ask", text: "Plain" });
  assert.deepEqual(chat.links, []);
  assert.equal("fromCardId" in chat, false);
  assert.equal("ticketIds" in chat, false);
});

test("trust and admission precede the cut, and a failed insert undoes it", async (t) => {
  const { tempRepoWithWorkspace, gitOutput } =
    await import("../../test-support/git-fixtures.js");
  const { repo, root } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = {
    folder: repo,
    worktree: true,
    permissionMode: "ask" as const,
    text: "hello",
  };
  t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", (folder: string) => {
    assert.equal(folder, fs.realpathSync(repo));
    return Promise.resolve(false);
  });
  await assert.rejects(svc.createChat(input), { code: CHAT_FOLDER_UNTRUSTED });
  const first = await svc.createChat({ permissionMode: "ask", text: "busy" });
  await waitFor(
    () =>
      Promise.resolve(streamSvc.chatStreamStatus(first.id).turn === "running"),
    5000,
    "busy",
  );
  const trusted = { ...input, trustFolder: true };
  await assert.rejects(svc.createChat(trusted), { code: "chat-cap-reached" });
  assert.equal(await gitOutput(repo, "branch", "--list", "chat/*"), "");
  await svc.deleteChat(first.id);
  const before = await gitOutput(repo, "worktree", "list", "--porcelain");
  t.mock.method(streamSvc.chatStreamTools, "resolveClaude", () =>
    Promise.resolve(null),
  );
  failChatWrites = true;
  try {
    await assert.rejects(svc.createChat(trusted), /disk full/);
  } finally {
    failChatWrites = false;
  }
  assert.equal(
    await gitOutput(repo, "worktree", "list", "--porcelain"),
    before,
  );
  assert.equal(await gitOutput(repo, "branch", "--list", "chat/*"), "");
  const chat = await svc.createChat(trusted);
  await failedRow(chat.id);
  assert.deepEqual(chat.worktree, {
    repo: fs.realpathSync(repo),
    branch: "chat/" + chat.id.slice(0, 8),
  });
  assert.equal(chat.scratch, false);
  assert.equal(
    chat.folder,
    path.join(fs.realpathSync(DISPATCH_DIR), "chats", chat.id, "repo"),
  );
  assert.deepEqual(
    svc.listChats().find((c) => c.id === chat.id)?.worktree,
    chat.worktree,
  );
  assert.deepEqual(await svc.deleteChat(chat.id), { worktree: "kept" });
  assert.ok(fs.existsSync(chat.folder));
});

for (const count of [0, 1]) {
  test(`a change during stop keeps the chat and worktree when the original count was ${count}`, async (t) => {
    const { tempRepoWithWorkspace } =
      await import("../../test-support/git-fixtures.js");
    const { repo, root } = await tempRepoWithWorkspace();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const chat = await svc.createChat({
      folder: repo,
      worktree: true,
      permissionMode: "ask",
      text: "hello",
    });
    if (count) fs.writeFileSync(path.join(chat.folder, "first"), "save");
    const stop = streamSvc.chatStreamTools.stopStream;
    t.mock.method(
      streamSvc.chatStreamTools,
      "stopStream",
      async (key: string) => {
        await stop(key);
        fs.writeFileSync(path.join(chat.folder, "late"), "save");
      },
    );
    await assert.rejects(
      svc.deleteChat(chat.id, {
        worktree: "remove",
        ...(count ? { discard: count } : {}),
      }),
      { status: 409, code: "worktree-dirty", details: { changed: count + 1 } },
    );
    assert.equal(svc.getChat(chat.id).folder, chat.folder);
    assert.ok(table.rows.has(chat.id));
    assert.ok(fs.existsSync(path.join(chat.folder, "late")));
  });
}

test("a permission change returns the same detail a second tab reads", async () => {
  const id = "permission-change";
  idleRow(id, env.root, false);
  const before = svc.getChat(id);
  const changed = await svc.updateChatPermission(id, "acceptEdits");
  assert.equal(before.permissionMode, "ask");
  assert.equal(changed.permissionMode, "acceptEdits");
  assert.deepEqual(svc.getChat(id), changed);
  await svc.updateChatPermission(id, "auto");
  assert.equal(svc.getChat(id).permissionMode, "auto");
});

test("permission history survives a cold read, ignores retries and starts from a safe mode", async () => {
  const id = "unknown-mode";
  idleRow(id, env.root, false);
  const row = table.rows.get(id);
  assert.ok(row);
  Reflect.set(row, "permissionMode", "unexpected");
  assert.equal(svc.getChat(id).permissionMode, "ask");
  await svc.updateChatPermission(id, "auto");
  await svc.updateChatPermission(id, "auto");
  await svc.updateChatPermission(id, "skip");
  const saved = table.getChat(id);
  assert.ok(saved);
  const cold = "permission-reload";
  table.rows.set(cold, { ...saved, id: cold });
  const changes = svc.getChat(cold).permissionChanges;
  assert.deepEqual(
    changes?.map(({ from, to }) => [from, to]),
    [
      ["ask", "auto"],
      ["auto", "skip"],
    ],
  );
  assert.ok(changes?.every(({ at }) => Number.isFinite(Date.parse(at))));
});

const limited: BucketedCandidate = {
  id: "a",
  state: "limited",
  limitedUntil: null,
  buckets: [],
};
const ready = { state: "ready", version: null, tested: true };
const room = { atLimit: false, ordinaryUsageAllowed: true };
const codex = streamSvc.chatStreamTools.lookupProvider("codex");

for (const permissionMode of ["ask", "acceptEdits", "auto", "skip"] as const) {
  test(`an exhausted chain starts Codex in ask mode with a durable notice after choosing ${permissionMode} even if launch fails`, async (t) => {
    t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
      Promise.resolve([limited, { ...limited, id: "b" }]),
    );
    t.mock.method(codex, "detect", () => Promise.resolve(ready));
    t.mock.method(codex.account, "usage", () => Promise.resolve(room));
    t.mock.method(codex, "open", () => Promise.reject(new Error("offline")));
    t.mock.method(streamSvc.chatStreamTools, "claudeTrusts", () =>
      Promise.resolve(false),
    );
    const input = {
      folder: fs.mkdtempSync(path.join(env.root, "untrusted-")),
      permissionMode,
      text: "hello",
      modelChoice: { model: "remembered" },
    };
    const before = table.rows.size;
    await assert.rejects(svc.createChat(input), {
      code: CHAT_FOLDER_UNTRUSTED,
    });
    assert.equal(table.rows.size, before);
    const chat = await svc.createChat({ ...input, trustFolder: true });
    await failedRow(chat.id);
    assert.equal(chat.provider, "codex");
    assert.equal(chat.permissionMode, "ask");
    assert.equal(table.getChat(chat.id)?.modelChoice, undefined);
    const page = await streamSvc.chatTranscriptPage(chat.id, { limit: 10 });
    assert.deepEqual(
      page.events.map((e) => e.type),
      ["notice"],
    );
    const notice =
      "Claude is at its usage limit. This chat started on Codex. To use Claude, pick it in a new chat when the limit resets.";
    assert.equal(
      page.events[0].type === "notice" && page.events[0].text,
      permissionMode === "ask"
        ? notice
        : notice +
            " Permissions are Supervised, because Codex chats support only that mode.",
    );
  });
}

test("an available, unknown or reset Claude account prevents a Codex probe", async (t) => {
  const probe = t.mock.method(codex, "detect", () => Promise.resolve(ready));
  let candidates = [limited];
  t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
    Promise.resolve(candidates),
  );
  for (const other of [
    { ...limited, state: "available" },
    { ...limited, state: "unknown" },
    { ...limited, limitedUntil: new Date(0).toISOString() },
  ] satisfies BucketedCandidate[]) {
    candidates = [limited, { ...other, id: "b" }];
    const chat = await svc.createChat({ permissionMode: "ask", text: "hi" });
    assert.equal(table.getChat(chat.id)?.provider, "claude");
    await stream.stopStream(streamSvc.chatKey(chat.id));
  }
  assert.equal(probe.mock.callCount(), 0);
});

test("picks, commands and images skip fallback", async (t) => {
  const probe = t.mock.method(codex, "detect", () => Promise.resolve(ready));
  t.mock.method(codex.account, "usage", () => Promise.resolve(room));
  const check = t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
    Promise.resolve([limited]),
  );
  const base = { permissionMode: "ask", text: "hello" } as const;
  const chat = await svc.createChat({ ...base, provider: "claude" });
  assert.equal(table.getChat(chat.id)?.provider, "claude");
  await stream.stopStream(streamSvc.chatKey(chat.id));
  await assert.rejects(
    svc.createChat({
      ...base,
      accountId: "f6666666-6666-4666-8666-666666666666",
    }),
    { code: "account-unknown" },
  );
  await assert.rejects(svc.createChat({ ...base, text: " /nosuch" }), {
    code: "command-unsupported",
  });
  assert.equal(check.mock.callCount(), 0);
  const image = await svc.createChat({
    ...base,
    attachments: [{ name: "pic.png", data: "iVBORw0KGgo=" }],
  });
  assert.equal(table.getChat(image.id)?.provider, "claude");
  assert.equal(probe.mock.callCount(), 0);
});

for (const [name, status, usage] of [
  ["signed out", { ...ready, state: "not-logged-in" }, room],
  ["limited", ready, { ...room, atLimit: true }],
  ["unknown", ready, { ...room, atLimit: null }],
  ["missing usage", ready, undefined],
  ["restricted", ready, { ...room, ordinaryUsageAllowed: false }],
  ["failed detect", new Error("offline"), room],
  ["failed usage", ready, new Error("offline")],
] as const) {
  test("Claude stays selected when Codex is " + name, async (t) => {
    t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
      Promise.resolve([limited]),
    );
    t.mock.method(codex, "detect", () =>
      status instanceof Error
        ? Promise.reject(status)
        : Promise.resolve(status),
    );
    t.mock.method(codex.account, "usage", () =>
      usage instanceof Error ? Promise.reject(usage) : Promise.resolve(usage),
    );
    const chat = await svc.createChat({ permissionMode: "skip", text: "hi" });
    assert.equal(table.getChat(chat.id)?.provider, "claude");
    assert.equal(chat.permissionMode, "skip");
  });
}

test("a source card deleted during the probe prevents insertion", async (t) => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "Source", "");
  cards.set(card.id, card);
  t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
    Promise.resolve([limited]),
  );
  t.mock.method(codex, "detect", () => {
    cards.delete(card.id);
    return Promise.resolve(ready);
  });
  t.mock.method(codex.account, "usage", () => Promise.resolve(room));
  const before = table.rows.size;
  await assert.rejects(
    svc.createChat({ text: "hi", permissionMode: "ask", fromCardId: card.id }),
    { code: "unknown-card" },
  );
  assert.equal(table.rows.size, before);
});

test("concurrent creates keep the automatic and explicit choices separate", async (t) => {
  setOrchestrationConfig({ linearApiKey: "", chatProcessCap: 2 });
  t.after(() => {
    setOrchestrationConfig({ linearApiKey: "", chatProcessCap: 1 });
  });
  t.mock.method(streamSvc.chatStreamTools, "candidates", () =>
    Promise.resolve([limited]),
  );
  t.mock.method(codex, "detect", () => Promise.resolve(ready));
  t.mock.method(codex.account, "usage", () => Promise.resolve(room));
  t.mock.method(codex, "open", () => Promise.reject(new Error("offline")));
  t.mock.method(streamSvc.chatStreamTools, "resolveClaude", () =>
    Promise.resolve(null),
  );
  const [automatic, picked] = await Promise.all([
    svc.createChat({ text: "one", permissionMode: "ask" }),
    svc.createChat({ text: "two", permissionMode: "ask", provider: "claude" }),
  ]);
  await Promise.all([failedRow(automatic.id), failedRow(picked.id)]);
  assert.equal(table.getChat(automatic.id)?.provider, "codex");
  assert.equal(table.getChat(picked.id)?.provider, "claude");
});
