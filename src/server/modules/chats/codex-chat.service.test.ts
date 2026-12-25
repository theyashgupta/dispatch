import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import { sessionProvider } from "../../../shared/active-session.js";
import { loadTestStore } from "../../test-support/fixtures.js";

const root = mkdtempSync(".cx-chat-");
process.env.DISPATCH_DIR = join(process.cwd(), root);
after(() => rmSync(root, { recursive: true, force: true }));
const store = await loadTestStore();
const { createChatSchema, chatModelSchema } = await import("./dto/index.js");
const chats = await import("./chats.service.js");
const stream = await import("./chat-stream.service.js");
const provider = stream.chatStreamTools.lookupProvider("codex");
const stop = await stream.startChats();
after(stop);
const input = {
  provider: "codex",
  permissionMode: "ask",
  text: "!hello",
} as const;
const models = [
  { value: "one", label: "One", efforts: ["minimal"] },
  { value: "two", label: "Two", efforts: ["high", "low"] },
];
const ready = { state: "ready", version: null, tested: true } as const;
const images = [{ name: "pic.png", data: "iVBORw0KGgo=" }];

void test("legacy rows use Claude", async () => {
  const id = randomUUID();
  const now = new Date().toISOString();
  await store.putChat({
    id,
    title: "old",
    folder: root,
    scratch: false,
    state: "idle",
    permissionMode: "ask",
    cost: 0,
    turnLost: false,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  assert.equal(sessionProvider(stream.requireChat(id)), "claude");
  await chats.deleteChat(id);
});

for (const state of [
  "not-installed",
  "not-logged-in",
  "too-old",
  "error",
] as const) {
  void test(
    "Codex refuses creation before storage when " + state,
    async (t) => {
      t.mock.method(provider, "detect", () =>
        Promise.resolve({ ...ready, state }),
      );
      await assert.rejects(chats.createChat(input), {
        status: 409,
        code: "provider-not-ready",
        details: { reason: state },
      });
      assert.deepEqual(chats.listChats(), []);
      assert.equal(existsSync(join(root, "chats")), false);
    },
  );
}

void test("Codex checks policy, uploads and the selected model before storage", async (t) => {
  t.mock.method(provider, "detect", () => Promise.resolve(ready));
  t.mock.method(provider, "models", () => Promise.resolve(models));
  await assert.rejects(chats.createChat({ ...input, permissionMode: "skip" }), {
    code: "invalid-permission-mode",
  });
  await assert.rejects(
    chats.createChat({ ...input, accountId: randomUUID() }),
    { code: "invalid-account" },
  );
  await assert.rejects(chats.createChat({ ...input, attachments: images }), {
    status: 400,
    code: "invalid-attachment",
  });
  for (const modelChoice of [
    { effort: "minimal" },
    { model: "two", effort: "minimal" },
    { model: "missing" },
  ]) {
    await assert.rejects(chats.createChat({ ...input, modelChoice }), {
      code: modelChoice.effort ? "invalid-effort" : "invalid-model",
    });
  }
  assert.deepEqual(chats.listChats(), []);
});

void test("Codex opens, queues, accepts a user denial, stops and cleans up after connection loss", async (t) => {
  t.mock.method(provider, "detect", () => Promise.resolve(ready));
  t.mock.method(provider, "models", () => Promise.resolve(models));
  t.mock.method(stream.chatStreamTools, "memoryCheck", () =>
    Promise.resolve({ ok: true }),
  );
  assert.ok(provider.stop && provider.record);
  const stopped: string[] = [];
  t.mock.method(
    provider,
    "stop",
    (key: string) => {
      stopped.push(key);
      return Promise.resolve();
    },
    {},
  );
  const deleted = t.mock.method(provider.record, "delete", () => {});
  type Open = Parameters<typeof provider.open>[0];
  type Session = Awaited<ReturnType<typeof provider.open>>;
  let open!: Open;
  const sent: unknown[] = [];
  const turns: ReturnType<Open["turn"]>[] = [];
  const answers: unknown[] = [];
  const thread = randomUUID();
  const modelChoice = { model: "one", effort: "minimal" };
  let initial: unknown;
  const mockOpen: typeof provider.open = (args) => {
    open = args;
    const base = {
      sessionId: args.sessionId,
      seq: 1,
      at: new Date().toISOString(),
    };
    const turnId = randomUUID();
    const session: Session = {
      nativeId: thread,
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      },
      terminal: () => null,
      history: () => Promise.resolve({ events: [], cursor: null }),
      configure: (options) => {
        if (options.model !== null) args.onModel?.(options.model, null);
        return Promise.resolve(options);
      },
      send(content) {
        sent.push(content);
        turns.push(args.turn());
        args.onEvent?.({
          ...base,
          type: "turn.started",
          turnId,
          source: "chat",
        });

        return Promise.resolve({ turnId });
      },
      answer(id, answer) {
        answers.push([id, answer]);
        args.onAnswered?.(id);
        return Promise.resolve();
      },
      cancel() {
        args.onEvent?.({
          ...base,
          type: "turn.ended",
          turnId,
          status: "cancelled",
          code: "interrupted",
        });
        return Promise.resolve({ stopped: true, restoreText: null });
      },
      close() {
        args.onExit?.({ code: null, signal: null });
        return Promise.resolve();
      },
    };
    initial = args.turn();
    args.onOpen?.(session);
    args.onEvent?.({ ...base, type: "session", nativeId: thread });
    return Promise.resolve(session);
  };
  t.mock.method(provider, "open", mockOpen);
  const { id } = await chats.createChat(
    createChatSchema.parse({ ...input, modelChoice }),
  );
  await setImmediate();
  assert.deepEqual(initial, { ...modelChoice, permissionPolicy: [] });
  assert.equal(open.claude, undefined);
  assert.equal(store.getChat(id)?.provider, "codex");
  assert.equal(chats.getChat(id).claudeAccountId, undefined);
  assert.deepEqual(sent, [input.text]);
  assert.deepEqual(await stream.chatCommandList(id), []);
  const messageId = randomUUID();
  await assert.rejects(
    stream.sendChatInput(id, "image", images, false, { id: messageId }),
    { status: 400 },
  );
  assert.equal(store.messageQueue().records?.find(messageId), undefined);
  await stream.sendChatInput(id, "queued", [], false, { id: messageId });
  open.onEvent?.({
    type: "request.opened",
    sessionId: open.sessionId,
    seq: 2,
    at: new Date().toISOString(),
    requestId: "1",
    toolName: "Bash",
    description: "check",
    input: {},
    suggestions: [],
    toolUseId: "tool",
  });
  assert.equal(stream.chatStreamStatus(id).requests[0].agent, "Codex");
  await stream.answerChat(id, "1", { choice: "deny" });
  assert.deepEqual(answers, [["1", { choice: "deny" }]]);
  assert.deepEqual(await stream.interruptChat(id), {
    stopped: true,
    restoreText: "queued",
  });
  assert.deepEqual((await stream.chatModelState(id)).options, models);
  await assert.rejects(
    stream.setChatModel(id, { model: "two", effort: "minimal" }),
    { code: "invalid-effort" },
  );
  await assert.rejects(stream.setChatModel(id, { model: "missing" }), {
    code: "invalid-model",
  });
  await stream.setChatModel(id, chatModelSchema.parse(modelChoice));
  await stream.setChatModel(id, { model: "two", effort: "high" });
  assert.equal(open.turn().model, "two");
  assert.equal(open.turn().effort, "high");
  await stream.setChatModel(id, { effort: "low" });
  await stream.sendChatInput(id, "/literal", []);
  assert.deepEqual(sent, ["!hello", "/literal"]);
  assert.deepEqual(turns.at(-1), {
    model: "two",
    effort: "low",
    permissionPolicy: [],
  });
  assert.deepEqual(await stream.interruptChat(id), {
    stopped: true,
    restoreText: null,
  });
  await stream.setChatModel(id, { model: "one" });
  assert.equal(open.turn().effort, null);
  assert.equal(
    await stream.setChatModel(id, chatModelSchema.parse({ effort: "minimal" })),
    "applied",
  );
  await assert.rejects(stream.setChatModel(id, { effort: "high" }), {
    code: "invalid-effort",
  });
  await stream.sendChatInput(id, "next", []);
  assert.equal(sent.at(-1), "next");
  assert.deepEqual(turns.at(-1), {
    model: "one",
    effort: "minimal",
    permissionPolicy: [],
  });
  open.onExit?.({ code: null, signal: null, reason: "Codex connection lost." });
  assert.match(
    stream.chatStreamStatus(id).notice ?? "",
    /Codex connection lost\./,
  );
  await stream.chatTranscriptPage(id, { limit: 10 });
  await stream.sendChatInput(id, "resume", []);
  assert.equal(open.nativeId, thread);
  await assert.rejects(stream.setChatModel(id, { model: "one" }), {
    code: "turn-running",
  });
  open.onExit?.({ code: null, signal: null, reason: "Codex connection lost." });
  await chats.deleteChat(id);
  assert.deepEqual(stopped, [stream.chatKey(id)]);
  assert.deepEqual(deleted.mock.calls[0].arguments, [thread]);
  assert.deepEqual(chats.listChats(), []);
});
