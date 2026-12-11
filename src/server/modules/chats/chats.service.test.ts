import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chatCapRefusal } from "../../../shared/chats.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeBoardRepository, fakeChatTable } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
const { setOrchestrationConfig } =
  await import("../../services/infra/config-holder.js");
const { DISPATCH_DIR } = await import("../../services/infra/paths.js");
const stream = await import("../../services/orchestration/stream-session.js");
const streamSvc = await import("./chat-stream.service.js");
const svc = await import("./chats.service.js");

const table = fakeChatTable();
setBoardRepository(fakeBoardRepository(table));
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
  const chat = await svc
    .createChat({ permissionMode: "ask", text: "Fix the bug" })
    .finally(() => {
      streamSvc.chatStreamTools.resolveClaude = resolveClaude;
    });
  assert.equal(chat.firstSendFailed, true);
  assert.ok(svc.listChats().some((c) => c.id === chat.id));
  const failed = streamSvc.chatStreamStatus(chat.id);
  assert.equal(failed.alive, false);
  assert.equal(failed.unsent, "Fix the bug");
  assert.equal(
    failed.notice,
    "Your message was not sent: claude-missing. Send it again to retry.",
  );

  streamSvc.chatStreamTools.resolveClaude = () => Promise.resolve(null);
  await assert
    .rejects(streamSvc.sendChatInput(chat.id, "Fix the bug now", []), {
      code: "claude-missing",
    })
    .finally(() => {
      streamSvc.chatStreamTools.resolveClaude = resolveClaude;
    });
  assert.equal(streamSvc.chatStreamStatus(chat.id).unsent, "Fix the bug now");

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
  assert.equal(svc.getChat(chat.id).firstSendFailed, undefined);
});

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
