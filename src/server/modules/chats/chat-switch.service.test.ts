import { ConflictError } from "../../shared/errors/index.js";
import { agentSessionId } from "../../../shared/active-session.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";
import {
  fakeBoardRepository,
  fakeChatTable,
} from "../../test-support/fake-board-repository.js";
import type { ProviderSession } from "../providers/index.js";
import type { ChatRow } from "./data/index.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const table = fakeChatTable();
setBoardRepository(
  fakeBoardRepository({
    ...table,
    listBoards: () => [],
    getWorkspaceFolders: () => ({ folders: [], lastUsed: null }),
  }),
);
const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
const { projectsDirOf, lookupProvider, CodexClient } =
  await import("../providers/index.js");
const {
  startChats,
  chatStreamTools,
  sendChatInput,
  pickChatProvider,
  chatTranscriptPage,
  chatKey,
} = await import("./chat-stream.service.js");
const { stopStream } =
  await import("../../services/orchestration/stream-session.js");
const { transcriptLimits } =
  await import("../../services/orchestration/session-transcript.js");
const project = projectsDirOf(CLAUDE_HOME_DIR, fs.realpathSync(env.root));
const codex = path.join(env.dispatchDir, "codex-events");
for (const dir of [project, codex]) fs.mkdirSync(dir, { recursive: true });
const stop = await startChats();
after(() => {
  stop();
  env.cleanup();
});
function chat(provider = "claude") {
  const id = randomUUID(),
    native = randomUUID();
  const row: ChatRow = {
    id,
    provider,
    claudeSessionId: native,
    title: "test",
    folder: env.root,
    scratch: false,
    permissionMode: "skip",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "",
    updatedAt: "",
    lastMessageAt: "",
  };
  table.rows.set(id, row);
  return {
    id,
    native,
    file: path.join(provider === "claude" ? project : codex, native + ".jsonl"),
    state: path.join(env.dispatchDir, "handoff", id + ".json"),
  };
}
const user = (uuid: string, text: string) =>
  JSON.stringify({ type: "user", uuid, message: { content: text } }) + "\n";
let ready = true,
  trusted = true,
  fails = false,
  inject = true;
const calls: string[] = [];
const prompts: string[] = [];
const packets: string[] = [];
const opens: string[][] = [];
function fakeProvider(provider: string): ReturnType<typeof lookupProvider> {
  return {
    ...lookupProvider(provider),
    detect: () => {
      calls.push("detect");
      return Promise.resolve({
        state: ready ? "ready" : "error",
        version: null,
        tested: false,
      });
    },
    open(input) {
      calls.push("open");
      if (fails) return Promise.reject(new Error("open failed"));
      const nativeId = input.nativeId ?? randomUUID();
      opens.push(input.claude?.argv ?? []);
      const child: ProviderSession = {
        nativeId,
        events: {
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.resolve({ done: true, value: undefined }),
          }),
        },
        configure: (options) => Promise.resolve(options),
        answer: () => Promise.resolve(),
        cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
        history: () => Promise.resolve({ events: [], cursor: null }),
        terminal: () => null,
        close() {
          input.onExit?.({ code: 0, signal: null });
          return Promise.resolve();
        },
        injectItems(context) {
          packets.push(context);
          return Promise.resolve(inject);
        },
        send(content) {
          assert.equal(typeof content, "string");
          if (typeof content !== "string")
            throw new Error("unexpected content");
          prompts.push(content);
          const id = randomUUID();
          fs.appendFileSync(
            path.join(
              provider === "claude" ? project : codex,
              nativeId + ".jsonl",
            ),
            provider === "claude"
              ? user(id, content)
              : JSON.stringify({
                  chat: { op: "new", type: "user", id, text: content },
                }) + "\n",
          );
          return Promise.resolve({ turnId: id });
        },
      };
      input.onOpen?.(child);
      input.onEvent?.({
        type: "session",
        sessionId: input.sessionId,
        nativeId,
        seq: 0,
        at: "",
      });
      return Promise.resolve(child);
    },
  };
}
Object.assign(chatStreamTools, {
  lookupProvider: fakeProvider,
  resolveAccount: () => Promise.resolve({ id: "default" }),
  resolveClaude: () => Promise.resolve("stub"),
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: () => Promise.resolve({ ok: true }),
  claudeTrusts: () => Promise.resolve(trusted),
});
async function finish(id: string) {
  await stopStream(chatKey(id));
  await new Promise((resolve) => setImmediate(resolve));
}
test("a recorded Claude chat keeps its original events and a pick only changes the pending row", async () => {
  const { id, file, state } = chat();
  fs.writeFileSync(
    file,
    user("first", "hello") +
      JSON.stringify({
        type: "assistant",
        uuid: "second",
        message: { content: [{ type: "text", text: "hello back" }] },
      }) +
      "\n",
  );
  const page = await chatTranscriptPage(id, { limit: 10 });
  assert.deepEqual(page.events, [
    { id: "first:0", seq: 0, type: "user", text: "hello" },
    { id: "second:0", seq: 1, type: "assistant", text: "hello back" },
  ]);
  await pickChatProvider(id, { provider: "codex" });
  assert.deepEqual(table.rows.get(id)?.pendingSwitch, { provider: "codex" });
  await pickChatProvider(id, { provider: "claude" });
  assert.equal(table.rows.get(id)?.pendingSwitch, undefined);
  assert.equal(fs.existsSync(state), false);
  assert.deepEqual(calls, []);
});
test("secrets, unavailability and failed opens leave the old row pending", async () => {
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("x", "ghp_" + "a".repeat(40)));
  await pickChatProvider(id, { provider: "codex" });
  const count = table.writes.length;
  await assert.rejects(sendChatInput(id, "next", []), {
    status: 409,
    details: {
      reason: "Secret in user_message 0",
      message: "Secret in user_message 0",
    },
  });
  assert.equal(table.writes.length, count);
  assert.deepEqual(calls, []);
  fs.writeFileSync(file, user("x", "safe"));
  ready = false;
  await assert.rejects(sendChatInput(id, "next", []), /provider-not-ready/);
  ready = true;
  fails = true;
  await assert.rejects(sendChatInput(id, "next", []), /open failed/);
  fails = false;
  assert.equal(fs.existsSync(state), false);
  assert.equal(table.rows.get(id)?.pendingSwitch?.provider, "codex");
});
test("round trip resumes both ids, pages across dividers and strips only recorded blocks", async () => {
  const { id, file, native } = chat();
  fs.writeFileSync(file, user("x", "original"));
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "second", []);
  await assert.rejects(pickChatProvider(id, { provider: "claude" }), {
    status: 409,
  });
  await finish(id);
  const thread = agentSessionId(table.rows.get(id) ?? {});
  assert.match(packets[0], /original/);
  assert.equal(prompts[0], "second");
  await pickChatProvider(id, { provider: "claude" });
  trusted = false;
  await assert.rejects(sendChatInput(id, "third", []), { status: 409 });
  trusted = true;
  await sendChatInput(id, "third", []);
  await finish(id);
  assert.equal(agentSessionId(table.rows.get(id) ?? {}), native);
  assert.equal(table.rows.get(id)?.permissionMode, "skip");
  assert.ok(opens.at(-1)?.includes("--resume"));
  assert.match(prompts[1], /second[\s\S]*third/);
  assert.doesNotMatch(prompts[1], /original/);
  const marker = prompts[1].split("\n")[0] + " literal";
  fs.appendFileSync(file, user("literal", marker));
  inject = false;
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "fourth", []);
  await finish(id);
  assert.equal(agentSessionId(table.rows.get(id) ?? {}), thread);
  assert.match(prompts[2], /delta[\s\S]*third[\s\S]*fourth/);
  assert.doesNotMatch(prompts[2], /original|second/);
  transcriptLimits.windowEvents = 2;
  const page = await chatTranscriptPage(id, { limit: 2 });
  assert.deepEqual(
    page.events.map((e) => e.type),
    ["provider_switch", "user"],
  );
  const older = await chatTranscriptPage(id, {
    limit: 10,
    before: page.events[0].seq,
  });
  assert.deepEqual(
    [...older.events, ...page.events].map((e) =>
      e.type === "user" ? e.text : e.type,
    ),
    [
      "original",
      "provider_switch",
      "second",
      "provider_switch",
      "third",
      marker,
      "provider_switch",
      "fourth",
    ],
  );
});
test("a Codex born chat gets a new Claude id only after trust", async () => {
  const { id, file } = chat("codex");
  fs.writeFileSync(
    file,
    JSON.stringify({
      chat: { op: "new", id: "one", type: "assistant", text: "past" },
    }) + "\n",
  );
  await pickChatProvider(id, { provider: "claude" });
  trusted = false;
  await assert.rejects(sendChatInput(id, "next", []), { status: 409 });
  trusted = true;
  await sendChatInput(id, "next", []);
  await finish(id);
  const argv = opens.at(-1) ?? [];
  assert.ok(argv.includes("--session-id"));
  assert.equal(
    argv[argv.indexOf("--session-id") + 1],
    agentSessionId(table.rows.get(id) ?? {}),
  );
});

test("Codex injection accepts a reply, falls back on -32601 and propagates other errors", async () => {
  for (const code of [0, -32601, -32600]) {
    const client = new CodexClient("", {}, (_, receive) =>
      Promise.resolve({
        close() {},
        send(value) {
          const { id, method, params } = JSON.parse(value) as {
            id?: number;
            method: string;
            params: unknown;
          };
          if (!id) return;
          if (method === "initialize") {
            receive(JSON.stringify({ id, result: {} }));
            return;
          }
          assert.equal(method, "thread/inject_items");
          assert.deepEqual(params, {
            threadId: "thread",
            items: [
              {
                type: "message",
                role: "user",
                content: [{ type: "input_text", text: "past" }],
              },
            ],
          });
          receive(
            JSON.stringify(
              code
                ? { id, error: { code, message: "unknown variant" } }
                : { id, result: {} },
            ),
          );
        },
      }),
    );
    await client.connect();
    const sent = client.injectItems("thread", "past");
    if (code === -32600) await assert.rejects(sent);
    else assert.equal(await sent, code === 0);
    client.close();
  }
});

test("restart during delivery replaces the uncertain thread on the next user send without a second divider", async () => {
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("first", "before"));
  const row = table.rows.get(id);
  assert.ok(row);
  row.pendingSwitch = { provider: "codex" };
  await assert.rejects(
    sendChatInput(id, "image", [{ name: "image.png", data: "iVBORw0KGgo=" }]),
    { status: 400 },
  );
  await sendChatInput(id, "after", []);
  await finish(id);
  const old = agentSessionId(table.rows.get(id) ?? {});
  const stored = JSON.parse(fs.readFileSync(state, "utf8")) as {
    deliveries: { status: string }[];
  };
  stored.deliveries[0].status = "pending";
  fs.writeFileSync(state, JSON.stringify(stored));
  await sendChatInput(id, "recover", []);
  await finish(id);
  assert.notEqual(agentSessionId(table.rows.get(id) ?? {}), old);
  assert.match(packets.at(-1) ?? "", /full[\s\S]*before[\s\S]*after/);
  assert.equal(
    (await chatTranscriptPage(id, { limit: 30 })).events.filter(
      (e) => e.type === "provider_switch",
    ).length,
    1,
  );
  assert.match(fs.readFileSync(state, "utf8"), /"unknown"/);
});

test("a modified on-disk block is scanned before the old process is stopped", async () => {
  const { id, file } = chat("codex");
  fs.writeFileSync(
    file,
    JSON.stringify({
      chat: { op: "new", id: "prior", type: "user", text: "prior text" },
    }) + "\n",
  );
  await pickChatProvider(id, { provider: "claude" });
  await sendChatInput(id, "follow", []);
  await finish(id);
  const log = path.join(
    project,
    agentSessionId(table.rows.get(id) ?? {}) + ".jsonl",
  );
  const raw = fs.readFileSync(log, "utf8");
  assert.match(raw, /prior text/);
  fs.writeFileSync(log, raw.replace("prior text", "ghp_" + "b".repeat(40)));
  await pickChatProvider(id, { provider: "codex" });
  const count = calls.length;
  await assert.rejects(sendChatInput(id, "again", []), /handoff-secret/);
  assert.equal(calls.length, count);
});

test("a clear before the first switch keeps earlier pages but limits context", async () => {
  const { id, file } = chat();
  const old = randomUUID();
  fs.writeFileSync(
    path.join(project, old + ".jsonl"),
    user("old", "forgotten"),
  );
  fs.writeFileSync(
    file,
    JSON.stringify({
      type: "derived-from",
      sessions: [{ type: "claude_code_session", via: "clear", id: old }],
    }) +
      "\n" +
      user("new", "remembered"),
  );
  await pickChatProvider(id, { provider: "codex" });
  const first = sendChatInput(id, "continue", []);
  await assert.rejects(sendChatInput(id, "duplicate", []), { status: 409 });
  await first;
  await finish(id);
  assert.match(packets.at(-1) ?? "", /remembered/);
  assert.doesNotMatch(packets.at(-1) ?? "", /forgotten/);
  const page = await chatTranscriptPage(id, { limit: 20 });
  assert.deepEqual(
    page.events.map((e) => (e.type === "user" ? e.text : e.type)),
    [
      "forgotten",
      "context_cleared",
      "remembered",
      "provider_switch",
      "continue",
    ],
  );
});

test("the picker refuses an open request or queued message with a reason", async (t) => {
  const { id } = chat();
  const status = chatStreamTools.status(id, chatKey(id));
  for (const busy of [{ queued: 1 }, { requests: [{}] }]) {
    const stub = t.mock.method(chatStreamTools, "status", () => ({
      ...status,
      ...busy,
    }));
    await assert.rejects(
      pickChatProvider(id, { provider: "codex" }),
      (error: unknown) =>
        error instanceof ConflictError &&
        typeof error.details?.reason === "string",
    );
    stub.mock.restore();
  }
});
