import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { setImmediate } from "node:timers/promises";
import fsp from "node:fs/promises";
import { join } from "node:path";
import test, { after, type TestContext } from "node:test";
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
  assert.deepEqual(await stream.chatCommandList(id), {
    commands: [],
    capabilities: { readsFileMentions: false },
  });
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
  assert.equal(store.messageQueue().records?.find(id)?.state, "delivered");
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

type OpenInput = Parameters<typeof provider.open>[0];
type TestSession = Awaited<ReturnType<typeof provider.open>>;

async function storedChat(
  t: TestContext,
  readyState: "ready" | "too-old" = "ready",
  stopServer: (key: string) => Promise<void> = () => Promise.resolve(),
) {
  const id = randomUUID();
  const now = new Date().toISOString();
  const thread = randomUUID();
  await stream.insertChat({
    id,
    provider: "codex",
    title: "stored",
    folder: join(process.cwd(), root),
    scratch: false,
    claudeSessionId: thread,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  t.mock.method(provider, "detect", () =>
    Promise.resolve({ ...ready, state: readyState }),
  );
  t.mock.method(stream.chatStreamTools, "memoryCheck", () =>
    Promise.resolve({ ok: true }),
  );
  t.mock.method(provider, "stop", stopServer, {});
  assert.ok(provider.record);
  t.mock.method(provider.record, "delete", () => {});
  t.after(async () => {
    if (stream.chatRecord(id)) await chats.deleteChat(id);
  });
  return id;
}

void test("a refused worktree delete keeps the chat readable and its queue moving during the check", async (t) => {
  const { tempRepoWithWorkspace } =
    await import("../../test-support/git-fixtures.js");
  const { withChatWorktree } = await import("./chat-worktree.service.js");
  const id = await storedChat(t);
  const { repo, root: fixture } = await tempRepoWithWorkspace();
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  await withChatWorktree(id, repo, (folder, worktree) =>
    stream.changeChat(id, (chat) => {
      chat.folder = folder;
      chat.worktree = worktree;
    }),
  );
  const folder = stream.requireChat(id).folder;
  await fsp.writeFile(join(folder, "dirty"), "data");
  let finish = () => {};
  const open = (args: OpenInput) => {
    const session: TestSession = {
      nativeId: args.nativeId ?? randomUUID(),
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      },
      terminal: () => null,
      history: () => Promise.resolve({ events: [], cursor: null }),
      configure: (options) => Promise.resolve(options),
      answer: () => assert.fail("unexpected answer"),
      send() {
        const turnId = randomUUID();
        const base = { sessionId: args.sessionId, turnId, at: "" };
        args.onEvent?.({
          ...base,
          seq: 1,
          type: "turn.started",
          source: "chat",
        });
        finish = () =>
          args.onEvent?.({
            ...base,
            seq: 2,
            type: "turn.ended",
            status: "completed",
            code: "success",
          });
        return Promise.resolve({ turnId });
      },
      cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
      close() {
        args.onExit?.({ code: null, signal: null });
        return Promise.resolve();
      },
    };
    args.onOpen?.(session);
    return Promise.resolve(session);
  };
  t.mock.method(provider, "open", open);
  await stream.sendChatInput(id, "first", [], false, { id: randomUUID() });
  await setImmediate();
  const next = randomUUID();
  await stream.sendChatInput(id, "next", [], false, { id: next });
  const queued = () => store.messageQueue().records?.find(next);
  assert.equal(queued()?.state, "waiting");
  let visible: string | undefined;
  const lstat = fsp.lstat;
  t.mock.method(
    fsp,
    "lstat",
    (path: string) => {
      if (path === folder) {
        visible = stream.chatRecord(id)?.id;
        finish();
      }
      return lstat(path);
    },
    { times: 1 },
  );
  await assert.rejects(chats.deleteChat(id, { worktree: "remove" }), {
    code: "worktree-dirty",
  });
  assert.equal(visible, id);
  assert.equal(queued()?.state, "sending");
});

void test("a failed provider stop warns once and does not prevent deletion", async (t) => {
  const id = await storedChat(t, "ready", () =>
    Promise.reject(new Error("unavailable")),
  );
  let warnings = 0;
  t.mock.method(console, "warn", (message: unknown) => {
    if (message === "[chats] provider stop failed") warnings++;
  });
  await chats.deleteChat(id);
  assert.equal(store.getChat(id), undefined);
  assert.equal(warnings, 1);
});

void test("a later Codex launch refuses an unavailable provider and keeps the queued text", async (t) => {
  const id = await storedChat(t, "too-old");
  const open = t.mock.method(provider, "open", () =>
    Promise.reject(new Error("unexpected open")),
  );
  await assert.rejects(stream.sendChatInput(id, "direct", []), {
    status: 409,
    code: "provider-not-ready",
    details: {
      reason: "Codex is not ready (too-old).",
      message: "Codex is not ready (too-old).",
    },
  });
  const key = randomUUID();
  await stream.sendChatInput(id, "queued", [], false, { id: key });
  await setImmediate();
  const row = store.messageQueue().records?.find(key);
  assert.equal(row?.state, "failed");
  assert.equal(row?.reason, "provider-not-ready");
  assert.equal(row?.text, "queued");
  assert.equal(open.mock.callCount(), 0);
});

for (const outcome of [
  "rejected",
  "accepted",
  "accepted after stop",
  "rejected after stop",
] as const) {
  void test(
    "Codex message storage when turn start is " + outcome,
    async (t) => {
      const id = await storedChat(t);
      const key = randomUUID();
      const turnId = randomUUID();
      const late = outcome.endsWith("after stop");
      const rejected = outcome.startsWith("rejected");
      let reply!: () => void;
      let cancel!: () => void;
      const open = (args: OpenInput) => {
        const base = {
          sessionId: args.sessionId,
          at: new Date().toISOString(),
          turnId,
        };
        const session: TestSession = {
          nativeId: args.nativeId ?? randomUUID(),
          events: {
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.resolve({ done: true, value: undefined }),
            }),
          },
          terminal: () => null,
          history: () => Promise.resolve({ events: [], cursor: null }),
          configure: (options) => Promise.resolve(options),
          answer: () => assert.fail("unexpected answer"),
          send() {
            return new Promise<{ turnId: string }>((resolve, reject) => {
              reply = () => {
                args.onEvent?.({
                  ...base,
                  seq: 1,
                  type: "turn.started",
                  source: "chat",
                });
                if (!rejected) {
                  resolve({ turnId });
                  return;
                }
                if (late)
                  args.onEvent?.({
                    ...base,
                    seq: 2,
                    type: "turn.ended",
                    status: "cancelled",
                    code: "interrupted",
                    undelivered: true,
                  });
                else
                  args.onEvent?.({
                    ...base,
                    seq: 2,
                    type: "turn.ended",
                    status: "failed",
                    code: "busy",
                    undelivered: true,
                    failure: {
                      kind: "busy",
                      code: "busy",
                      message: "Busy",
                      retry: "now",
                    },
                  });
                reject(new Error("refused"));
              };
              if (!late) reply();
            });
          },
          cancel() {
            cancel = () =>
              args.onEvent?.({
                ...base,
                seq: 2,
                type: "turn.ended",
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
        args.onOpen?.(session);
        return Promise.resolve(session);
      };
      t.mock.method(provider, "open", open);
      await stream.sendChatInput(
        id,
        "keep me",
        [{ name: "note.txt", data: "aGk=" }],
        false,
        { id: key },
      );
      await setImmediate();
      const row = () => store.messageQueue().records?.find(key);
      if (late || !rejected) {
        assert.equal(
          (await stream.interruptChat(id, randomUUID())).stopped,
          true,
        );
        if (late) {
          assert.equal(row()?.state, "sending");
          reply();
          await setImmediate();
        }
        if (!rejected) {
          assert.equal(row()?.state, "delivered");
          cancel();
        }
      }
      assert.equal(row()?.state, rejected ? "failed" : "delivered");
      assert.equal(row()?.text, rejected ? "keep me" : "");
      assert.deepEqual(
        row()?.files.map((file) => file.name),
        rejected ? ["note.txt"] : [],
      );
    },
  );
}

for (const action of [
  "delete",
  "stop",
  "interrupt",
  "delete child",
  "fail",
  "send failed",
  "deny",
  "limit",
  "cap",
  "late cap",
  "unavailable",
  "cancel",
  "restart",
  "during launch",
  "stop during launch",
  "interrupt during launch",
  "interrupt child during launch",
  "interrupt failure",
  "delete failure",
  "abort insert",
  "idle",
] as const) {
  void test("delegated Codex turn handles " + action, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const caller = await storedChat(
      t,
      action === "unavailable" ? "too-old" : "ready",
    );
    t.mock.method(provider, "models", () => Promise.resolve(models));
    t.mock.method(provider.account, "usage", () =>
      Promise.resolve({
        atLimit: action === "limit",
        ordinaryUsageAllowed: true,
        rateLimitReachedType: null,
      }),
    );
    const port = chats.chatDelegation;
    assert.equal(port.allowed(caller), false);
    assert.throws(() => {
      void port.delegate(caller, 1, "work");
    });
    await stream.changeChat(caller, (chat) => {
      chat.provider = "claude";
      delete chat.claudeSessionId;
    });
    assert.ok(port.allowed(caller));
    let checks = 0;
    if (action === "cap" || action === "late cap")
      t.mock.method(stream.chatStreamTools, "memoryCheck", () =>
        Promise.resolve(
          action === "late cap" && checks++ === 0
            ? { ok: true }
            : { ok: false, reason: "low" },
        ),
      );
    let started = () => {};
    const readyToAnswer = new Promise<void>((resolve) => {
      started = resolve;
    });
    let launch = () => {};
    let finish = () => {};
    let answers = 0;
    let closed = 0;
    const secret = "Az9k".repeat(8);
    const open = (args: OpenInput) => {
      if (action === "fail") return Promise.reject(new Error("cannot launch"));
      const base = { sessionId: args.sessionId, turnId: "t", at: "", seq: 1 };
      const session: TestSession = {
        nativeId: randomUUID(),
        events: {
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.resolve({ done: true, value: undefined }),
          }),
        },
        terminal: () => null,
        history: () => Promise.resolve({ events: [], cursor: null }),
        configure: (options) => Promise.resolve(options),
        answer(id) {
          answers++;
          args.onAnswered?.(id);
          return Promise.resolve();
        },
        send(content) {
          if (content === "idle" || content === "later") {
            args.onEvent?.({
              ...base,
              turnId: content,
              type: "turn.started",
              source: "chat",
            });
            args.onEvent?.({
              ...base,
              turnId: content,
              type: "turn.ended",
              status: "completed",
              code: "success",
              lastAnswer: content,
            });
            return Promise.resolve({ turnId: content });
          }
          assert.equal(content, "work");
          assert.equal(args.turn().model, "one");
          if (action === "send failed")
            return Promise.reject(new Error("not sent"));
          args.onEvent?.({ ...base, type: "turn.started", source: "chat" });
          args.onEvent?.({
            ...base,
            type: "request.opened",
            requestId: "r",
            toolName: "Edit " + secret,
            description: "change " + secret,
            input: {},
            suggestions: [],
            toolUseId: "e",
          });
          finish = () =>
            args.onEvent?.({
              ...base,
              type: "turn.ended",
              status: "completed",
              code: "success",
            });
          started();
          return Promise.resolve({ turnId: "t" });
        },
        cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
        close() {
          closed++;
          args.onExit?.({ code: null, signal: null });
          return action.endsWith(" failure")
            ? Promise.reject(new Error("child stop"))
            : Promise.resolve();
        },
      };
      if (action.endsWith("during launch"))
        return new Promise<TestSession>((resolve) => {
          launch = () => {
            args.onOpen?.(session);
            resolve(session);
          };
          started();
        });
      args.onOpen?.(session);
      return Promise.resolve(session);
    };
    t.mock.method(provider, "open", open);
    if (action === "idle") {
      t.mock.method(
        stream.chatStreamTools.lookupProvider("claude"),
        "open",
        open,
      );
      t.mock.method(stream.chatStreamTools, "resolveClaude", () =>
        Promise.resolve("stub"),
      );
      t.mock.method(stream.chatStreamTools, "resolveAccount", () =>
        Promise.resolve({ id: randomUUID(), configDir: root }),
      );
      t.mock.method(stream.chatStreamTools, "prepareAccountDir", () =>
        Promise.resolve(),
      );
      await stream.sendChatInput(caller, "idle", []);
    }
    if (action === "abort insert") {
      const put = store.putChat.bind(store);
      const remove = store.deleteChat.bind(store);
      let removed = () => {};
      const discarded = new Promise<void>((resolve) => {
        removed = resolve;
      });
      t.mock.method(store, "deleteChat", async (id: string) => {
        await remove(id);
        removed();
      });
      t.mock.method(
        store,
        "putChat",
        async (row: Parameters<typeof put>[0]) => {
          await put(row);
          if (row.parent) await stream.calls.stop(caller);
        },
      );
      const result = await port.delegate(caller, 1, "work");
      assert.ok(typeof result !== "string");
      await discarded;
      assert.equal(store.getChat(result.callId), undefined);
      return;
    }
    let pending = port.delegate(caller, 1, "work", "one");
    if (
      [
        "limit",
        "cap",
        "late cap",
        "fail",
        "send failed",
        "unavailable",
      ].includes(action)
    ) {
      const result = await pending;
      assert.ok(typeof result !== "string");
      assert.equal(result.state, "failed");
      assert.ok(result.text);
      if (action !== "fail" && action !== "send failed")
        assert.equal(store.getChat(result.callId), undefined);
      else await chats.deleteChat(result.callId);
      return;
    }
    await readyToAnswer;
    const child = store
      .listChats()
      .find((row) => row.parent?.chatId === caller);
    assert.ok(child);
    assert.equal(child.folder, stream.requireChat(caller).folder);
    assert.equal(child.permissionMode, "ask");
    assert.equal(child.scratch, false);
    assert.ok(!("worktree" in child));
    assert.equal(port.allowed(child.id), false);
    assert.equal(
      (await port.read(caller, "call_status", child.id)).state,
      "running",
    );
    if (action === "restart") {
      port.clear();
      await pending;
      assert.equal(closed, 1);
      assert.equal(
        (await port.read(caller, "wait", child.id)).state,
        "unknown",
      );
      assert.equal(port.allowed(child.id), false);
      const restored = { ...child, id: randomUUID(), provider: "claude" };
      await store.putChat(restored);
      assert.equal(port.allowed(restored.id), false);
      assert.throws(() => {
        void port.delegate(restored.id, 1, "nested");
      });
      await stream.changeChat(restored.id, (row) => {
        row.provider = "codex";
      });
      await stream.sendChatInput(restored.id, "later", []);
      await stream.removeChat(caller, () => {
        assert.equal(closed, 2);
        return Promise.resolve();
      });
      await chats.deleteChat(restored.id);
      await chats.deleteChat(child.id);
      return;
    }
    if (action.endsWith(" failure")) {
      if (action === "delete failure") {
        await assert.rejects(chats.deleteChat(caller), /child stop/);
        assert.ok(store.getChat(caller));
      } else {
        await setImmediate();
        const warnings: string[] = [];
        t.mock.method(console, "warn", (message: unknown) => {
          if (message === "Cannot stop the delegated chat.")
            warnings.push(message);
        });
        await stream.interruptChat(caller, randomUUID());
        assert.equal(warnings.length, 1);
      }
      const result = await pending;
      assert.ok(typeof result !== "string");
      assert.equal(result.state, "failed");
      assert.equal(stream.chatStreamStatus(child.id).alive, false);
      if (action === "delete failure") await chats.deleteChat(caller);
      await chats.deleteChat(child.id);
      return;
    }
    if (action.endsWith("during launch")) {
      const removing =
        action === "during launch"
          ? chats.deleteChat(caller)
          : action === "stop during launch"
            ? stream.chatStreamTools.stopStream(stream.chatKey(caller))
            : stream.interruptChat(
                action === "interrupt child during launch" ? child.id : caller,
              );
      if (action === "interrupt child during launch") await removing;
      launch();
      await removing;
      await setImmediate();
      assert.equal(
        store.messageQueue().records?.find(child.id)?.state,
        "failed",
      );
    } else if (action === "idle") {
      assert.equal(child.parent?.turnId, "idle");
      assert.ok(!stream.idleStopTick(Number.MAX_SAFE_INTEGER).includes(caller));
      await port.read(caller, "cancel_call", child.id);
    } else if (action === "cancel")
      await port.read(caller, "cancel_call", child.id);
    else if (action === "deny") {
      t.mock.timers.tick(45000);
      const timeout = await pending;
      assert.ok(typeof timeout !== "string");
      assert.equal(timeout.state, "running");
      assert.equal(answers, 0);
      assert.equal(stream.chatStreamStatus(child.id).requests.length, 1);
      pending = port.read(caller, "wait", child.id);
      const deny = () => stream.answerChat(child.id, "r", { choice: "deny" });
      const replies = await Promise.allSettled([deny(), deny()]);
      assert.equal(replies.filter((r) => r.status === "fulfilled").length, 1);
      finish();
    } else if (action === "delete") await chats.deleteChat(caller);
    else if (action === "delete child") await chats.deleteChat(child.id);
    else if (action === "stop")
      await stream.chatStreamTools.stopStream(stream.chatKey(caller));
    else await stream.interruptChat(caller, randomUUID());
    const result = await pending;
    assert.ok(typeof result !== "string");
    assert.equal(result.state, action === "deny" ? "completed" : "cancelled");
    assert.equal(result.denied.length, action === "deny" ? 1 : 0);
    assert.equal(answers, result.denied.length);
    if (action === "delete")
      assert.equal(
        (await port.read(caller, "wait", child.id)).state,
        "unknown",
      );
    if (action !== "deny")
      assert.equal(closed, action === "interrupt child during launch" ? 0 : 1);
    else {
      assert.deepEqual(result.denied, [
        { toolName: "Edit [masked]", description: "change [masked]" },
      ]);
      await stream.sendChatInput(child.id, "later", []);
      assert.deepEqual(
        await port.read(caller, "call_status", child.id),
        result,
      );
      await stream.removeChat(caller, () => {
        assert.equal(closed, 1);
        return Promise.resolve();
      });
      assert.equal(
        (await port.read(caller, "wait", child.id)).state,
        "unknown",
      );
    }
    if (stream.chatRecord(child.id)) {
      assert.equal(stream.requireChat(child.id).state, "idle");
      await chats.deleteChat(child.id);
    }
  });
}

for (const scenario of [
  "live child",
  "failed close",
  "restart",
  "delete child first",
  "send during delete",
  "send after failed delete",
  "delete during admission",
]) {
  void test(
    "no folder removal while a child may run: " + scenario,
    async (t) => {
      const child = randomUUID();
      const key = stream.chatKey(child);
      const order: string[] = [];
      const launch =
        scenario === "live child" ||
        scenario === "failed close" ||
        scenario === "delete child first";
      let exited = !launch;
      const caller = await storedChat(t, "ready", async (sessionId) => {
        await Promise.resolve();
        assert.ok(exited);
        order.push(sessionId);
        if (
          order.length === 1 ||
          (scenario === "delete child first" && order.length === 2)
        )
          throw new Error("process still running");
      });
      const folder = join(realpathSync(root), "chats", caller);
      mkdirSync(folder, { recursive: true });
      await stream.changeChat(caller, (chat) => {
        chat.provider = "claude";
        chat.scratch = true;
        chat.folder = folder;
        delete chat.claudeSessionId;
      });
      await store.putChat({
        ...stream.requireChat(caller),
        id: child,
        provider: "codex",
        scratch: false,
        parent: { chatId: caller, turnId: "t" },
      });
      const open = (args: OpenInput) => {
        exited = false;
        const session: TestSession = {
          nativeId: randomUUID(),
          events: {
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.resolve({ done: true, value: undefined }),
            }),
          },
          terminal: () => null,
          history: () => Promise.resolve({ events: [], cursor: null }),
          configure: (options) => Promise.resolve(options),
          send: () => Promise.resolve({ turnId: "t" }),
          answer: () => assert.fail("unexpected answer"),
          cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
          close() {
            args.onExit?.({ code: null, signal: null });
            exited = true;
            return scenario === "failed close" ||
              scenario === "delete child first"
              ? Promise.reject(new Error("close failed"))
              : Promise.resolve();
          },
        };
        args.onOpen?.(session);
        return Promise.resolve(session);
      };
      const opened = t.mock.method(provider, "open", open);
      const conflict = { status: 409, code: "parent-chat-deleting" };
      if (launch) await stream.sendChatInput(child, "work", []);
      if (scenario === "failed close" || scenario === "delete child first")
        await assert.rejects(
          stream.chatStreamTools.stopStream(key),
          /close failed/,
        );
      if (scenario === "delete child first") {
        await assert.rejects(chats.deleteChat(child), /process still running/);
        assert.ok(store.getChat(child));
      }
      if (scenario === "delete during admission") {
        let removal: Promise<void> | undefined;
        t.mock.method(stream.chatStreamTools, "memoryCheck", () => {
          removal = assert.rejects(
            chats.deleteChat(caller),
            /process still running/,
          );
          return Promise.resolve({ ok: true });
        });
        await assert.rejects(stream.sendChatInput(child, "work", []), conflict);
        assert.ok(removal);
        await removal;
        assert.equal(opened.mock.callCount(), 0);
      } else
        await assert.rejects(chats.deleteChat(caller), /process still running/);
      const attempts = scenario === "delete child first" ? [key, key] : [key];
      assert.deepEqual(order, attempts);
      assert.ok(store.getChat(caller));
      assert.ok(existsSync(folder));
      if (scenario === "send during delete") {
        let started = () => {},
          resume = () => {};
        const removing = new Promise<void>((resolve) => {
          started = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          resume = resolve;
        });
        const rm = fsp.rm.bind(fsp);
        t.mock.method(fsp, "rm", async (...args: Parameters<typeof rm>) => {
          started();
          await gate;
          await rm(...args);
        });
        const pending = chats.deleteChat(caller);
        await removing;
        try {
          await assert.rejects(
            stream.sendChatInput(child, "work", []),
            conflict,
          );
          assert.equal(opened.mock.callCount(), 0);
        } finally {
          resume();
          await pending;
        }
        assert.equal(existsSync(folder), false);
        await chats.deleteChat(child);
        return;
      }
      if (scenario === "send after failed delete") {
        await stream.sendChatInput(child, "retry", []);
        assert.equal(stream.chatStreamStatus(child).alive, true);
        await stream.changeChat(caller, (row) => {
          row.scratch = false;
          row.worktree = { repo: folder, branch: "linked" };
        });
        assert.deepEqual(await chats.deleteChat(caller, { worktree: "keep" }), {
          worktree: "kept",
        });
        await stream.sendChatInput(child, "again", []);
        assert.equal(opened.mock.callCount(), 2);
        await chats.deleteChat(child);
        return;
      }
      await stream.removeChat(caller, () => {
        order.push("afterStop");
        return Promise.resolve();
      });
      assert.deepEqual(order, [...attempts, key, "afterStop"]);
      await chats.deleteChat(child);
    },
  );
}
