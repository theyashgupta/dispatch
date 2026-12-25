import type { Request, Response, Router } from "express";
import type { StoredAttachment } from "../../store/board-db.js";
import type { QueueRow } from "../chat-queue/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { agentSessionId } from "../../../shared/active-session.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { hash, randomUUID } from "node:crypto";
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
const rows = new Map<string, QueueRow>();
const queue = fakeBoardRepository({}).messageQueue();
const uploads = new Map<string, StoredAttachment[]>();
queue.attachments = {
  save(key, _owner, files) {
    uploads.set(key, [...(uploads.get(key) ?? []), ...files]);
  },
  list: (key) => uploads.get(key) ?? [],
  find: (key, id) => uploads.get(key)?.find((file) => file.id === id),
};
queue.records = {
  transaction: (step) => step(),
  find: (id) => rows.get(id),
  list: (key) =>
    [...rows.values()]
      .filter((r) => r.sessionId === key)
      .sort((a, b) => a.position - b.position),
  waiting: () => [],
  queued: () => 0,
  save: (r) => {
    rows.set(r.id, r);
  },
  delete: (key) => {
    for (const [id, row] of rows) if (row.sessionId === key) rows.delete(id);
  },
};
setBoardRepository(
  fakeBoardRepository({
    messageQueue: () => queue,
    ...table,
    deleteChat: (id) => table.deleteChat(id),
    listBoards: () => [],
    getWorkspaceFolders: () => ({ folders: [], lastUsed: null }),
  }),
);
const { setOrchestrationConfig, CLAUDE_HOME_DIR } =
  await import("../../shared/config/index.js");
const { projectsDirOf, lookupProvider, CodexClient } =
  await import("../providers/index.js");
const {
  startChats,
  removeChat,
  admitChat,
  chatStreamTools,
  requireChat,
  sendChatInput,
  interruptChat,
  pickChatProvider,
  chatTranscriptPage,
  chatKey,
} = await import("./chat-stream.service.js");
const { stopStream } =
  await import("../../services/orchestration/stream-session.js");
const { getChat } = await import("./chats.service.js");
const { chatsRouter } = await import("./chats.controller.js");
const { queueRouter, HELD_MAX, HELD_BYTES_MAX, storing, sweepQueue } =
  await import("../chat-queue/index.js");
const { hiddenOf, transcriptLimits } =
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
    row,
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
const stopped: string[] = [];
const resolved: string[] = [];
const trustChecks: string[] = [];
let stopFails = false,
  injectFails = false,
  inlineFails = false,
  gap = false;
let clear: (id: string) => void;
let completeTurn: () => void;
let declineSteer: () => void;
const codexLine = (text: string) =>
  JSON.stringify({
    chat: { op: "new", type: "user", id: randomUUID(), text },
  }) + "\n";
const prompts: string[] = [];
const packets: string[] = [];
const opens: string[][] = [];
function fakeProvider(
  provider: string,
  onInject?: () => void,
): ReturnType<typeof lookupProvider> {
  return {
    ...lookupProvider(provider),
    stop(key) {
      stopped.push(provider + ":" + key);
      return stopFails ? Promise.reject(new Error("stop")) : Promise.resolve();
    },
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
      if (gap && provider === "codex" && input.nativeId)
        fs.appendFileSync(
          path.join(codex, nativeId + ".jsonl"),
          codexLine("late item"),
        );
      clear = (id) =>
        input.onEvent?.({
          type: "session",
          sessionId: input.sessionId,
          nativeId: id,
          seq: 1,
          at: "",
        });
      const child: ProviderSession = {
        canSteer: provider === "codex",
        steer(_id, _text, finishSteer) {
          declineSteer = () => finishSteer("declined");
        },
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
          onInject?.();
          packets.push(context);
          if (injectFails)
            return Promise.reject(new Error("private failure detail"));
          return Promise.resolve(inject);
        },
        send(content) {
          assert.equal(typeof content, "string");
          if (typeof content !== "string")
            throw new Error("unexpected content");
          prompts.push(content);
          const id = randomUUID();
          completeTurn = () =>
            input.onEvent?.({
              type: "turn.ended",
              sessionId: input.sessionId,
              seq: 2,
              at: "",
              turnId: id,
              status: "completed",
              code: "success",
            });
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
          if (inlineFails) return Promise.reject(new Error("send failed"));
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
  resolveAccount: (id: string) => {
    resolved.push(id);
    return Promise.resolve({ id: "default" });
  },
  chosenAccountRefusal: () => Promise.resolve(null),
  assertUsableAccount: () => Promise.resolve(),
  accountLabel: () => Promise.resolve("test"),
  resolveClaude: () => Promise.resolve("stub"),
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: () => Promise.resolve({ ok: true }),
  claudeTrusts: (folder: string) => {
    trustChecks.push(folder);
    return Promise.resolve(trusted);
  },
});
async function finish(id: string) {
  await stopStream(chatKey(id));
  await new Promise((resolve) => setImmediate(resolve));
}
test("a recorded Claude chat keeps its original events and a pick only changes the pending row", async () => {
  const { id, file, state } = chat();
  const fixture = (name: string) =>
    fs
      .readFileSync(
        new URL(
          "../../test-support/fixtures/transcripts/" + name + ".jsonl",
          import.meta.url,
        ),
        "utf8",
      )
      .split("\n")[0] + "\n";
  fs.writeFileSync(path.join(project, "before.jsonl"), fixture("user"));
  fs.writeFileSync(file, clearLine("before") + fixture("assistant-text"));
  const page = await chatTranscriptPage(id, { limit: 2 });
  assert.equal(page.hasOlder, true);
  const older = await chatTranscriptPage(id, {
    before: page.events[0].seq,
    limit: 2,
  });
  assert.equal(older.hasOlder, false);
  assert.deepEqual(
    [...older.events, ...page.events],
    [
      {
        type: "user",
        text: "Please fix the failing test in src/a.ts",
        id: "00000000-0000-4000-8000-000000000001:0",
        seq: 0,
        at: "2026-12-01T10:00:01.000Z",
      },
      { type: "context_cleared", id: "cleared:before", seq: 1 },
      {
        type: "assistant",
        text: "I will **fix** the test.",
        id: "00000000-0000-4000-8000-000000000009:0",
        seq: 2,
        at: "2026-12-01T10:00:09.000Z",
      },
    ],
  );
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
      reason:
        "Switch stopped: message 1 looks like it contains a secret. Stay on Claude.",
      message:
        "Switch stopped: message 1 looks like it contains a secret. Stay on Claude.",
    },
  });
  assert.equal(table.writes.length, count);
  assert.deepEqual(calls, []);
  fs.writeFileSync(file, user("x", "safe"));
  ready = false;
  await assert.rejects(sendChatInput(id, "next", []), /provider-not-ready/);
  ready = true;
  fails = true;
  const reason =
    "Dispatch could not transfer the chat history. Try again or choose another provider.";
  await assert.rejects(sendChatInput(id, "next", []), {
    status: 409,
    code: "handoff-failed",
    details: { reason, message: reason },
  });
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
  assert.equal(getChat(id).permissionMode, "ask");
  const thread = agentSessionId(table.rows.get(id) ?? {});
  assert.match(packets[0], /original/);
  assert.equal(prompts[0], "second");
  await pickChatProvider(id, { provider: "claude" });
  assert.equal(getChat(id).permissionMode, "skip");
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
  const originalWindow = transcriptLimits.windowEvents;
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
  transcriptLimits.windowEvents = originalWindow;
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

test("Codex injection accepts a reply, falls back on both missing method codes and propagates other errors", async () => {
  for (const code of [0, -32601, -32600, -32001]) {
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
    if (code === -32001) await assert.rejects(sent);
    else assert.equal(await sent, code === 0);
    client.close();
  }
});

test("a queued switch claims once before injection, refuses concurrent sends and skips the delivered retry", async (t) => {
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("before", "prior text"));
  await pickChatProvider(id, { provider: "codex" });
  const claims: string[] = [];
  t.mock.method(chatStreamTools, "lookupProvider", (provider: string) =>
    fakeProvider(provider, () => claims.push(fs.readFileSync(state, "utf8"))),
  );
  const records = queue.records;
  assert.ok(records);
  t.mock.method(records, "waiting", (key: string) =>
    records.list(key).filter((row) => row.state === "waiting"),
  );
  const options = { id: randomUUID() };
  const send = () => sendChatInput(id, "next", [], false, options);
  const count = prompts.length;
  const first = send();
  await assert.rejects(sendChatInput(id, "concurrent", []), {
    code: "chat-busy",
  });
  await first;
  await finish(id);
  assert.match(fs.readFileSync(state, "utf8"), /"status":"delivered"/);
  await send();
  assert.equal(prompts.length, count + 1);
  assert.equal(claims.length, 1);
  assert.match(claims[0], /"status":"pending"/);
});

test("a delivered command retry keeps its receipt after a provider pick", async () => {
  const { id } = chat();
  const message = held(id);
  message.state = "delivered";
  message.text = "";
  await pickChatProvider(id, { provider: "codex" });
  const before = [calls.length, stopped.length, table.writes.length];
  assert.equal(
    await sendChatInput(id, "/clear", [], false, { id: message.id }),
    "delivered",
  );
  assert.deepEqual([calls.length, stopped.length, table.writes.length], before);
  assert.deepEqual(requireChat(id).pendingSwitch, { provider: "codex" });
});

test("a command retry stays locked while the first POST is still storing", async () => {
  const { id } = chat();
  await pickChatProvider(id, { provider: "codex" });
  const message = randomUUID();
  storing.add(message);
  try {
    assert.throws(
      () => sendChatInput(id, "/clear", [], false, { id: message }),
      { code: "still-storing", status: 409 },
    );
    assert.ok(storing.has(message));
  } finally {
    storing.delete(message);
  }
});

test("commands cannot send history or change a saved pick in either direction", async () => {
  for (const provider of ["claude", "codex"] as const) {
    const { id, file, state } = chat(provider === "codex" ? "claude" : "codex");
    fs.writeFileSync(
      file,
      provider === "codex" ? user("before", "safe") : codexLine("safe"),
    );
    await pickChatProvider(id, { provider });
    const before = [calls.length, stopped.length, table.writes.length];
    for (const text of [
      "/clear",
      "\u0001/clear",
      "  /compact now",
      "/custom:action",
    ]) {
      const message = randomUUID();
      await assert.rejects(
        sendChatInput(id, text, [], false, { id: message }),
        {
          status: 409,
          code: "handoff-command",
          details: {
            reason:
              "Send a message or cancel the switch before using a command.",
            message:
              "Send a message or cancel the switch before using a command.",
          },
        },
      );
      assert.equal(rows.has(message), false);
      assert.deepEqual(
        [calls.length, stopped.length, table.writes.length],
        before,
      );
      assert.deepEqual(table.rows.get(id)?.pendingSwitch, { provider });
      assert.equal(fs.existsSync(state), false);
    }
  }
});

test("clear cannot resend history during recovery in either direction", async () => {
  for (const provider of ["claude", "codex"] as const) {
    const { id, file, state } = chat(provider === "codex" ? "claude" : "codex");
    fs.writeFileSync(
      file,
      provider === "codex" ? user("before", "safe") : codexLine("safe"),
    );
    await turn(id, provider, "next");
    assert.equal(requireChat(id).pendingSwitch, undefined);
    const delivered = fs.readFileSync(state, "utf8");
    const pending = delivered.replace(/"delivered"/, '"pending"');
    assert.notEqual(pending, delivered);
    const before = [calls.length, stopped.length, table.writes.length];
    for (const contents of [pending, delivered]) {
      if (contents === delivered) {
        const dir = provider === "codex" ? codex : project;
        fs.unlinkSync(path.join(dir, nativeOf(id) + ".jsonl"));
      }
      fs.writeFileSync(state, contents);
      const reason = "Send a message first to restore the chat context.";
      for (const text of ["  /clear", "  \u0001/clear"]) {
        const message = randomUUID();
        await assert.rejects(
          sendChatInput(id, text, [], false, { id: message }),
          {
            code: "handoff-command",
            status: 409,
            details: { reason, message: reason },
          },
        );
        assert.equal(fs.readFileSync(state, "utf8"), contents);
        assert.equal(rows.has(message), false);
      }
      assert.deepEqual(
        [calls.length, stopped.length, table.writes.length],
        before,
      );
    }
  }
});

test("a missing required transcript gives a safe conflict before contacting the provider", async () => {
  const { id, row, state, native } = chat("codex");
  row.handoffSegments = 1;
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(
    state,
    JSON.stringify({
      segments: [
        { provider: "codex", nativeId: native, start: 0, lastDelivered: null },
      ],
      deliveries: [],
    }),
  );
  await pickChatProvider(id, { provider: "claude" });
  const before = calls.length;
  const reason =
    "Dispatch could not transfer the chat history. Try again or choose another provider.";
  await assert.rejects(sendChatInput(id, "next", []), {
    code: "handoff-failed",
    status: 409,
    details: { message: reason, reason },
  });
  assert.equal(calls.length, before);
  assert.equal(table.rows.get(id)?.pendingSwitch?.provider, "claude");
});

test("a current provider model pick cancels the handoff and saves the model", async () => {
  const { id } = chat();
  await pickChatProvider(id, { provider: "codex" });
  assert.equal(getChat(id).permissionMode, "ask");
  const modelChoice = { model: "claude-sonnet-5-5", effort: "high" };
  await pickChatProvider(id, { provider: "claude", modelChoice });
  const detail = getChat(id);
  assert.equal(detail.pendingSwitch, undefined);
  assert.equal(detail.permissionMode, "skip");
  assert.deepEqual(detail.modelChoice, modelChoice);
});

test("a model change rechecks the turn and provider before cancelling a handoff", async (t) => {
  const { modelTools } =
    await import("../../services/orchestration/session-model.js");
  for (const change of ["turn", "provider"]) {
    const { id } = chat();
    await pickChatProvider(id, { provider: "codex" });
    const status = chatStreamTools.status(id, chatKey(id));
    const save = t.mock.method(modelTools, "setStreamModel", () => {
      if (change === "provider") requireChat(id).provider = "codex";
      else {
        t.mock.method(chatStreamTools, "status", () => ({
          ...status,
          turn: "running",
        }));
      }
      return Promise.resolve();
    });
    await assert.rejects(
      pickChatProvider(id, {
        provider: "claude",
        modelChoice: { model: "claude-sonnet-5-5" },
      }),
      { status: 409, code: "chat-busy" },
    );
    assert.equal(save.mock.callCount(), 1);
    assert.deepEqual(requireChat(id).pendingSwitch, { provider: "codex" });
    t.mock.restoreAll();
  }
});

test("a queued handoff scans both directions before storing a message or contacting a provider", async () => {
  for (const provider of ["codex", "claude"] as const) {
    const { id, file, state } = chat(
      provider === "claude" ? "codex" : "claude",
    );
    await pickChatProvider(id, { provider });
    const count = calls.length;
    const writes = table.writes.length;
    const secret = "npm_" + "x".repeat(40);
    const stops = stopped.length;
    for (const kind of ["message", "user_message", "file"]) {
      const prior = kind === "user_message" ? secret : "safe";
      const uploads =
        kind === "file"
          ? [
              { name: "safe.txt", data: "aGVsbG8=" },
              { name: secret + ".txt", data: "aGVsbG8=" },
            ]
          : [];
      fs.writeFileSync(
        file,
        provider === "codex" ? user("before", prior) : codexLine(prior),
      );
      const message = randomUUID();
      const current = provider === "codex" ? "Claude" : "Codex";
      const reason =
        kind === "user_message"
          ? `Switch stopped: message 1 looks like it contains a secret. Stay on ${current}.`
          : kind === "file"
            ? `Switch stopped: an attached file name in your new message looks like it contains a secret. Remove the secret, or stay on ${current}.`
            : `Switch stopped: your new message looks like it contains a secret. Remove the secret, or stay on ${current}.`;
      await assert.rejects(
        sendChatInput(
          id,
          kind === "message" ? secret : "next",
          uploads,
          false,
          {
            id: message,
          },
        ),
        {
          code: "handoff-secret",
          details: { reason, message: reason },
        },
      );
      assert.equal(stopped.length, stops);
      assert.equal(rows.has(message), false);
      assert.equal(calls.length, count);
      assert.equal(table.writes.length, writes);
      assert.equal(fs.existsSync(state), false);
    }
  }
});

test("a split secret can be fixed by changing the draft", async () => {
  const { id, file } = chat();
  fs.writeFileSync(file, user("first", "ask") + user("second", "token:"));
  await pickChatProvider(id, { provider: "codex" });
  const reason =
    "Switch stopped: message 2 and your new message together look like they contain a secret. Change your new message, or stay on Claude.";
  await assert.rejects(sendChatInput(id, "v".repeat(32), []), {
    code: "handoff-secret",
    details: { reason, message: reason },
  });
});

test("an unknown chat or unavailable receiver cannot claim delivery", async () => {
  await assert.rejects(sendChatInput(randomUUID(), "message", []), {
    code: "unknown-chat",
  });
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("before", "prior text"));
  await pickChatProvider(id, { provider: "codex" });
  ready = false;
  try {
    await assert.rejects(sendChatInput(id, "next", []), {
      code: "provider-not-ready",
    });
    assert.equal(fs.existsSync(state), false);
  } finally {
    ready = true;
  }
});

test("a receiver without an injection method gets one inline packet and leaves no pending claim", async (t) => {
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("before", "prior text"));
  const codexProvider = fakeProvider("codex");
  const withoutInjection: ReturnType<typeof lookupProvider> = {
    ...codexProvider,
    async open(input) {
      const session = await codexProvider.open(input);
      delete session.injectItems;
      return session;
    },
  };
  t.mock.method(chatStreamTools, "lookupProvider", (provider: string) =>
    provider === "codex" ? withoutInjection : fakeProvider(provider),
  );
  const count = prompts.length;
  const injected = packets.length;
  await turn(id, "codex", "next");
  assert.equal(prompts.length, count + 1);
  assert.equal(packets.length, injected);
  assert.match(prompts[count], /full[\s\S]*prior text[\s\S]*next/);
  assert.match(fs.readFileSync(state, "utf8"), /"status":"delivered"/);
});

test("restart during delivery replaces the uncertain thread on the next user send without a second divider", async () => {
  const { id, file, state } = chat();
  fs.writeFileSync(file, user("first", "before"));
  const row = table.rows.get(id);
  assert.ok(row);
  row.pendingSwitch = { provider: "codex" };
  await assert.rejects(
    sendChatInput(id, "image", [{ name: "image.png", data: "iVBORw0KGgo=" }]),
    {
      status: 400,
      details: {
        rule: "type",
        reason:
          "Codex does not accept images. Remove the image or change provider.",
      },
    },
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

function clearLine(id: string) {
  return (
    JSON.stringify({
      type: "derived-from",
      sessions: [{ type: "claude_code_session", via: "clear", id }],
    }) + "\n"
  );
}
function post(router: Router, url: string, body: object, userFetch = true) {
  return requestRoute(router, "POST", url, body, userFetch);
}
function requestRoute(
  router: Router,
  method: "DELETE" | "POST",
  url: string,
  body: object,
  userFetch = true,
) {
  return new Promise<{ status: number; body?: unknown }>((resolve, reject) => {
    const request = {
      method,
      url,
      body,
      headers: userFetch ? { "sec-fetch-site": "same-origin" } : {},
    } as Request;
    let status = 200;
    const response = {
      status(code: number) {
        status = code;
        return this;
      },
      end() {
        resolve({ status });
      },
      json(value: unknown) {
        resolve({ status, body: value });
      },
    };
    router(request, response as unknown as Response, reject);
  });
}
function held(id: string, image = false) {
  const row: QueueRow = {
    id: randomUUID(),
    sessionId: chatKey(id),
    ownerId: id,
    state: "held",
    system: false,
    holdId: randomUUID(),
    text: "held",
    position: 0,
    rev: 1,
    reason: "stopped",
    files: image ? [{ kind: "image", name: "test.png" }] : [],
  };
  rows.set(row.id, row);
  return row;
}
function nativeOf(id: string) {
  const native = agentSessionId(table.rows.get(id) ?? {});
  assert.ok(native);
  return native;
}
async function turn(id: string, provider: "codex" | "claude", text: string) {
  await pickChatProvider(id, { provider });
  await sendChatInput(id, text, []);
  await finish(id);
}
async function timeline(id: string) {
  return (await chatTranscriptPage(id, { limit: 100 })).events.map((e) =>
    e.type === "user" ? e.text : e.type,
  );
}

test("the provider route requires a user fetch and rejects held and waiting user rows", async () => {
  const { id } = chat();
  const url = "/chats/" + id + "/provider";
  const pick = { provider: "codex" };
  assert.equal((await post(chatsRouter, url, pick, false)).status, 403);
  assert.equal((await post(chatsRouter, url, pick)).status, 204);
  const row = held(id);
  for (const state of ["waiting", "held"] as const) {
    row.state = state;
    const result = await post(chatsRouter, url, pick);
    assert.equal(result.status, 409);
    assert.match(
      JSON.stringify(result.body),
      /reason.*Send or delete the queued messages first\./,
    );
    await assert.rejects(sendChatInput(id, "blocked", []), { status: 409 });
  }
  await pickChatProvider(id, { provider: "claude" });
  assert.equal(table.rows.get(id)?.pendingSwitch, undefined);
  row.system = true;
  assert.equal((await post(chatsRouter, url, pick)).status, 204);
  rows.clear();
});

test("an unreadable queue blocks the pick, the switch and the last check before stopping", async (t) => {
  const records = queue.records;
  assert.ok(records);
  const reason =
    "Could not read the message queue. Try switching providers again.";
  const pick = { provider: "codex" } as const;
  for (const stage of ["pick", "send", "recheck"]) {
    for (const fault of ["sweep", "queued", "list", "find"] as const) {
      if (fault === "find" && stage !== "send") continue;
      const label = stage + " " + fault;
      const { id, file, state } = chat();
      fs.writeFileSync(file, user("old", "history"));
      if (stage !== "pick") await pickChatProvider(id, pick);
      const message = randomUUID();
      const before = [
        stopped.length,
        opens.length,
        prompts.length,
        table.writes.length,
      ];
      const stop = t.mock.method(chatStreamTools, "closeSwitchStream", () =>
        Promise.resolve(),
      );
      const fail = () => {
        throw new Error("queue unavailable");
      };
      const breakRead = () => {
        if (fault === "sweep") {
          t.mock.method(queue, "sweepQueue", fail);
          sweepQueue();
        } else {
          t.mock.method(records, fault, fail);
        }
      };
      if (stage === "recheck") {
        t.mock.method(chatStreamTools, "lookupProvider", (provider: string) => {
          const adapter = fakeProvider(provider);
          return {
            ...adapter,
            async detect() {
              const result = await adapter.detect();
              breakRead();
              return result;
            },
          };
        });
      } else breakRead();
      try {
        await assert.rejects(
          async () =>
            stage === "pick"
              ? await pickChatProvider(id, pick)
              : await sendChatInput(
                  id,
                  "next",
                  [],
                  false,
                  fault === "find" ? { id: message } : {},
                ),
          {
            status: 409,
            code: "queue-read-failed",
            details: { reason, message: reason },
          },
          label,
        );
        assert.equal(stop.mock.callCount(), 0, label);
        assert.deepEqual(
          [stopped.length, opens.length, prompts.length, table.writes.length],
          before,
          label,
        );
        assert.deepEqual(
          table.rows.get(id)?.pendingSwitch,
          stage === "pick" ? undefined : pick,
          label,
        );
        assert.equal(rows.has(message), false, label);
        assert.equal(fs.existsSync(state), false, label);
      } finally {
        t.mock.restoreAll();
        if (fault === "sweep") sweepQueue();
      }
    }
  }
});

test("after restart a saved pick still checks held messages before opening", async () => {
  const { id, row } = chat();
  row.pendingSwitch = { provider: "codex" };
  held(id, true);
  const count = opens.length;
  await assert.rejects(sendChatInput(id, "go", []), { status: 409 });
  assert.equal(opens.length, count);
  assert.equal(table.rows.get(id)?.provider, "claude");
  rows.clear();
});
test("Codex rejects an image in a held row on explicit release", async () => {
  const { id } = chat("codex");
  const row = held(id, true);
  const response = await post(queueRouter, "/queue/release", {
    sessionId: row.sessionId,
    holdId: row.holdId,
  });
  assert.equal(response.status, 400);
  assert.match(JSON.stringify(response.body), /image/i);
  assert.equal(rows.get(row.id)?.state, "held");
  rows.clear();
});

test("send now refuses an image on the selected failed Codex row", async () => {
  const { id } = chat("codex");
  const row = held(id, true);
  row.state = "failed";
  row.holdId = null;
  const response = await post(queueRouter, "/queue/" + row.id + "/send", {
    rev: row.rev,
  });
  assert.equal(response.status, 400);
  assert.match(JSON.stringify(response.body), /image/i);
  assert.equal(rows.get(row.id)?.state, "failed");
  rows.delete(row.id);
});

test("steer and queue refuse secrets and commands before a provider change", async () => {
  for (const provider of ["claude", "codex"] as const) {
    const { id, file } = chat(provider === "codex" ? "claude" : "codex");
    fs.writeFileSync(
      file,
      provider === "codex" ? user("before", "safe") : codexLine("safe"),
    );
    await pickChatProvider(id, { provider });
    const before = [calls.length, prompts.length, stopped.length];
    for (const delivery of ["steer", "queue"]) {
      for (const [text, error] of [
        ["  \u0001/clear", "handoff-command"],
        ["npm_" + "x".repeat(40), "handoff-secret"],
      ] as const) {
        const message = randomUUID();
        const response = await post(chatsRouter, "/chats/" + id + "/input", {
          id: message,
          delivery,
          text,
        });
        assert.equal(response.status, 409);
        assert.ok(response.body && typeof response.body === "object");
        assert.ok("error" in response.body);
        assert.equal(response.body.error, error);
        assert.equal(rows.has(message), false);
      }
    }
    assert.deepEqual([calls.length, prompts.length, stopped.length], before);
    assert.deepEqual(requireChat(id).pendingSwitch, { provider });
  }
});

test("an earlier Codex Stop does not hold the first message after switching to Claude", async (t) => {
  const { id, file } = chat();
  fs.writeFileSync(file, user("before", "history"));
  const records = queue.records;
  assert.ok(records);
  t.mock.method(records, "waiting", (key: string) =>
    records.list(key).filter((row) => row.state === "waiting"),
  );
  t.after(() => finish(id));
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "start", []);
  assert.equal((await interruptChat(id, randomUUID())).stopped, true);
  completeTurn();

  await pickChatProvider(id, { provider: "claude" });
  const message = randomUUID();
  const count = prompts.length;
  await sendChatInput(id, "continue in Claude", [], false, { id: message });
  assert.equal(prompts.length, count + 1);
  assert.match(prompts[count], /continue in Claude/);
  assert.equal(rows.get(message)?.state, "sending");
  assert.equal(rows.get(message)?.holdId, null);
});

test("a late steer decline cannot queue work for a pending provider pick", async () => {
  const { id, file } = chat();
  fs.writeFileSync(file, user("before", "safe"));
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "start", []);
  const message = randomUUID();
  assert.equal(
    await sendChatInput(id, "follow", [], false, {
      id: message,
      delivery: "steer",
    }),
    "sending",
  );
  completeTurn();
  await pickChatProvider(id, { provider: "claude" });
  declineSteer();
  assert.equal(rows.get(message)?.state, "failed");
  assert.deepEqual(requireChat(id).pendingSwitch, { provider: "claude" });
  await finish(id);
});

test("send now cannot retry a failed command across a provider switch", async () => {
  const { id, file } = chat();
  fs.writeFileSync(file, user("before", "safe"));
  const row = held(id);
  row.state = "failed";
  row.holdId = null;
  row.text = "  \u0001/clear";
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "start", []);
  completeTurn();
  const response = await post(queueRouter, "/queue/" + row.id + "/send", {
    rev: row.rev,
  });
  assert.equal(response.status, 409);
  const reason =
    "Dispatch cannot send this command again after a provider switch. Type it as a new message.";
  assert.deepEqual(response.body, {
    error: "handoff-command",
    reason,
    message: reason,
  });
  assert.equal(rows.get(row.id)?.state, "failed");
  await finish(id);
});

test("after switching, only failed retries are scanned for secrets in text and attachment names", async (t) => {
  const records = queue.records;
  assert.ok(records);
  t.mock.method(records, "waiting", (key: string) =>
    records.list(key).filter((row) => row.state === "waiting"),
  );
  const secret = "npm_" + "x".repeat(40);
  const attachment = path.join(env.root, "attachment.txt");
  fs.writeFileSync(attachment, "example");
  const cases = [
    ["failed", "text"],
    ["failed", "file"],
    ["held", "text"],
    ["held", "file"],
    ["release", "text"],
    ["release", "file"],
    ["batch", "file"],
    ["alsoHeld", "text"],
    ["implicit", "text"],
    ["failed", "clean"],
  ] as const;
  for (const provider of ["codex", "claude"] as const) {
    for (const [action, value] of cases) {
      const label = provider + " " + action + " " + value;
      const { id, file } = chat(provider === "claude" ? "codex" : "claude");
      fs.writeFileSync(
        file,
        provider === "codex" ? user("old", "history") : codexLine("history"),
      );
      const failed = held(id);
      failed.state = "failed";
      failed.holdId = null;
      failed.text = "retry this";
      const addSecret = (row: QueueRow) => {
        if (value === "text") row.text = secret;
        if (value === "file")
          row.files = [
            {
              kind: "text",
              name: secret + ".txt",
              path: attachment,
              sha256: hash("sha256", "example"),
            },
          ];
      };
      if (action === "failed") addSecret(failed);
      if (value === "clean") {
        const other = held(id);
        other.state = "failed";
        other.holdId = null;
        other.text = secret;
      }
      await pickChatProvider(id, { provider });
      await sendChatInput(id, "switch safely", []);
      completeTurn();
      const row =
        action === "failed" || action === "alsoHeld" ? failed : held(id);
      const extra =
        action === "batch" || action === "alsoHeld" ? held(id) : undefined;
      if (extra) {
        if (action === "batch") extra.holdId = row.holdId;
        addSecret(extra);
      } else if (action !== "failed") addSecret(row);
      const count = prompts.length;
      if (action === "failed" && value === "text") {
        const unreadable = t.mock.method(records, "find", () => {
          throw new Error("failed row unavailable");
        });
        await assert.rejects(
          post(queueRouter, "/queue/" + row.id + "/send", { rev: row.rev }),
          /failed row unavailable/,
        );
        unreadable.mock.restore();
        assert.equal(prompts.length, count, label);
        assert.deepEqual(rows.get(row.id), row, label);
      }
      if (action === "implicit") {
        await sendChatInput(id, "continue", [], false, { id: randomUUID() });
        assert.deepEqual(prompts.slice(count), ["continue"], label);
        assert.equal(rows.get(row.id)?.state, "waiting", label);
      } else {
        const response =
          action === "release" || action === "batch"
            ? await post(queueRouter, "/queue/release", {
                sessionId: row.sessionId,
                holdId: row.holdId,
              })
            : await post(queueRouter, "/queue/" + row.id + "/send", {
                rev: row.rev,
              });
        if (action === "failed" && value !== "clean") {
          const reason =
            value === "file"
              ? "Message not sent: an attached file name in this message looks like it contains a secret. Remove the secret and send a new message."
              : "Message not sent: this message looks like it contains a secret. Remove the secret and send a new message.";
          assert.equal(response.status, 409, label);
          assert.deepEqual(
            response.body,
            { error: "handoff-secret", reason, message: reason },
            label,
          );
          assert.equal(prompts.length, count, label);
          assert.deepEqual(rows.get(row.id), row, label);
        } else {
          assert.equal(response.status, 200, label);
          assert.equal(rows.get(row.id)?.state, "sending", label);
          assert.equal(prompts.length, count + 1, label);
          if (extra) assert.equal(rows.get(extra.id)?.state, "waiting", label);
          if (value === "clean")
            assert.equal(prompts[count], "retry this", label);
        }
      }
      await finish(id);
    }
  }
});

test("trust follows scratch, worktree repository and confirmed picked folder", async () => {
  trusted = false;
  const scratch = chat("codex");
  scratch.row.scratch = true;
  const count = trustChecks.length;
  await turn(scratch.id, "claude", "scratch");
  assert.equal(trustChecks.length, count);
  const work = chat("codex");
  work.row.worktree = { repo: path.join(env.root, "source"), branch: "topic" };
  await pickChatProvider(work.id, { provider: "claude" });
  await assert.rejects(sendChatInput(work.id, "work", []), /folder-untrusted/);
  assert.equal(trustChecks.at(-1), work.row.worktree.repo);
  trusted = true;
  await sendChatInput(work.id, "work", []);
  await finish(work.id);
  trusted = false;
  const picked = chat("codex");
  await pickChatProvider(picked.id, { provider: "claude" });
  await assert.rejects(sendChatInput(picked.id, "go", []), /folder-untrusted/);
  assert.equal(
    (
      await post(chatsRouter, "/chats/" + picked.id + "/provider", {
        provider: "claude",
        trustFolder: true,
      })
    ).status,
    204,
  );
  await sendChatInput(picked.id, "go", []);
  await finish(picked.id);
  trusted = true;
});

test("a scratch chat returns on the new active selection and a queued pick takes precedence", async () => {
  const scratch = chat();
  scratch.row.scratch = true;
  fs.writeFileSync(scratch.file, user("x", "start"));
  await turn(scratch.id, "codex", "other");
  const active = randomUUID();
  setOrchestrationConfig({ linearApiKey: "", activeClaudeAccountId: active });
  trusted = false;
  await turn(scratch.id, "claude", "back");
  assert.equal(resolved.at(-1), active);
  trusted = true;
  const queued = chat("codex");
  queued.row.pendingClaudeAccountId = randomUUID();
  await turn(queued.id, "claude", "queued");
  assert.equal(resolved.at(-1), queued.row.pendingClaudeAccountId);
  assert.equal(table.rows.get(queued.id)?.pendingClaudeAccountId, undefined);
  setOrchestrationConfig({ linearApiKey: "" });
});

test("a detached old Codex process must stop even when the stream is gone", async () => {
  const { id, state } = chat("codex");
  await pickChatProvider(id, { provider: "claude" });
  stopFails = true;
  const count = opens.length;
  const reason = "Dispatch could not stop Codex. Try again.";
  await assert.rejects(sendChatInput(id, "switch", []), {
    status: 409,
    details: { reason, message: reason },
  });
  stopFails = false;
  assert.equal(stopped.at(-1), "codex:" + chatKey(id));
  assert.equal(opens.length, count);
  assert.equal(fs.existsSync(state), false);
  assert.equal(table.rows.get(id)?.pendingSwitch?.provider, "claude");
});

test("Claude recovery sends the full packet ahead of held messages without another trust prompt", async (t) => {
  const { id, file } = chat("codex");
  fs.writeFileSync(file, codexLine("earlier"));
  await turn(id, "claude", "lost");
  const old = nativeOf(id);
  fs.rmSync(path.join(project, old + ".jsonl"));
  const row = held(id);
  const result = await post(queueRouter, "/queue/release", {
    sessionId: row.sessionId,
    holdId: row.holdId,
  });
  assert.equal(result.status, 409);
  assert.equal(rows.get(row.id)?.state, "held");
  const records = queue.records;
  assert.ok(records);
  t.mock.method(records, "waiting", (key: string) =>
    records.list(key).filter((r) => r.state === "waiting"),
  );
  t.mock.method(
    records,
    "queued",
    (key: string) =>
      records
        .list(key)
        .filter((r) => r.state === "held" || r.state === "waiting").length,
  );
  const trust = t.mock.method(chatStreamTools, "claudeTrusts", () =>
    Promise.resolve(false),
  );
  const retry = randomUUID();
  await sendChatInput(id, "retry", [], false, { id: retry });
  assert.equal(trust.mock.callCount(), 0);
  assert.equal(rows.get(retry)?.state, "sending");
  assert.equal(rows.get(row.id)?.state, "waiting");
  await finish(id);
  assert.notEqual(nativeOf(id), old);
  assert.match(prompts.at(-1) ?? "", /full[\s\S]*earlier[\s\S]*retry/);
});

test("a lost Claude file recovers without a preceding queue release", async () => {
  const direct = chat("codex");
  fs.writeFileSync(direct.file, codexLine("older"));
  await turn(direct.id, "claude", "lost");
  fs.rmSync(path.join(project, nativeOf(direct.id) + ".jsonl"));
  await sendChatInput(direct.id, "direct", []);
  await finish(direct.id);
  assert.match(prompts.at(-1) ?? "", /full[\s\S]*older[\s\S]*direct/);
});

test("chat deletion retains the handoff on failure and cleans every Codex log on success", async (t) => {
  const record = lookupProvider("codex").record;
  assert.ok(record);
  const cases = [
    "second log failure",
    "row failure",
    "current log failure",
    "earlier log failure",
    "switch running",
    "clean",
    "damaged",
    "uncommitted",
    "several",
  ] as const;
  for (const scenario of cases) {
    const { id, file, state, native } = chat(
      scenario === "uncommitted" ? "claude" : "codex",
    );
    const logs: string[] = [];
    if (scenario === "uncommitted") {
      const next = randomUUID();
      const log = path.join(codex, next + ".jsonl");
      fs.writeFileSync(log, codexLine("uncommitted"));
      logs.push(log);
      fs.writeFileSync(file, user("first", "start"));
      fs.mkdirSync(path.dirname(state), { recursive: true });
      fs.writeFileSync(
        state,
        JSON.stringify({
          segments: [
            {
              provider: "codex",
              nativeId: next,
              start: 0,
              lastDelivered: null,
            },
          ],
          deliveries: [],
        }),
      );
    } else {
      logs.push(file);
      fs.writeFileSync(file, codexLine("start"));
      await turn(id, "claude", "first");
      const multiple =
        scenario === "several" || scenario === "second log failure";
      if (multiple) fs.rmSync(file);
      if (scenario !== "earlier log failure" && scenario !== "switch running")
        await turn(id, "codex", "second");
      if (multiple) {
        const second = path.join(codex, nativeOf(id) + ".jsonl");
        assert.notEqual(second, file);
        logs.push(second);
        await turn(id, "claude", "last");
        fs.writeFileSync(file, codexLine("saved"));
      }
      if (scenario === "damaged") fs.writeFileSync(state, "{");
    }
    const before = fs.readFileSync(state, "utf8");
    if (
      scenario === "current log failure" ||
      scenario === "earlier log failure" ||
      scenario === "second log failure" ||
      scenario === "row failure"
    ) {
      const contents = logs.map((file) => fs.readFileSync(file, "utf8"));
      const original = record.delete.bind(record);
      const fault =
        scenario === "row failure"
          ? t.mock.method(table, "deleteChat", () =>
              Promise.reject(new Error("delete failed")),
            )
          : t.mock.method(record, "delete", (thread: string) => {
              if (scenario === "second log failure" && thread === native)
                return original(thread);
              throw new Error("delete failed");
            });
      await assert.rejects(removeChat(id), /delete failed/);
      fault.mock.restore();
      assert.equal(fs.readFileSync(state, "utf8"), before);
      assert.ok(table.rows.has(id));
      assert.deepEqual(
        logs.map((file) => fs.readFileSync(file, "utf8")),
        contents,
        scenario,
      );
    }
    if (scenario === "switch running") {
      await pickChatProvider(id, { provider: "codex" });
      const sending = sendChatInput(id, "switch", []);
      await assert.rejects(removeChat(id), { code: "chat-delete-failed" });
      assert.ok(table.rows.has(id));
      assert.equal(fs.readFileSync(state, "utf8"), before);
      assert.ok(fs.existsSync(file));
      await sending;
      await finish(id);
    }
    await removeChat(id);
    assert.equal(table.rows.has(id), false, scenario);
    for (const log of [...logs, state])
      assert.equal(fs.existsSync(log), false, scenario);
  }
});

test("recovery and provider changes check queued rows before opening and allow a retry after removal", async (t) => {
  const blocked = "Send or delete the queued messages first.";
  const full = "The queue is full. Remove a message first.";
  const cases = [
    ["same", "count", full],
    ["same", "bytes", full],
    ["same", "upload", full],
    ["same", "empty", null],
    ["same", "held", null],
    ["same", "waiting", null],
    ["same", "failed", null],
    ["other", "count", blocked],
    ["other", "bytes", blocked],
    ["other", "empty", null],
    ["other", "held", blocked],
    ["other", "waiting", blocked],
    ["other", "failed", null],
  ] as const;
  const records = queue.records;
  assert.ok(records);
  t.mock.method(records, "waiting", (key: string) =>
    records.list(key).filter((r) => r.state === "waiting"),
  );
  for (const [pick, kind, reason] of cases) {
    const label = pick + " " + kind;
    const { id, file, state } = chat("codex");
    fs.writeFileSync(file, codexLine("history"));
    await turn(id, "claude", "old");
    const old = nativeOf(id);
    if (pick === "same") fs.rmSync(path.join(project, old + ".jsonl"));
    else await pickChatProvider(id, { provider: "codex" });
    const count = kind === "empty" ? 0 : kind === "count" ? HELD_MAX : 1;
    const pending = Array.from({ length: count }, () => held(id));
    if (kind === "waiting" || kind === "failed") {
      pending[0].state = kind;
      pending[0].holdId = null;
    }
    if (kind === "bytes" || kind === "upload") {
      pending[0].files = [
        {
          name: "image.png",
          kind: "image",
          size:
            HELD_BYTES_MAX -
            pending[0].text.length -
            (kind === "upload" ? 4 : 2),
        },
      ];
    }
    const before = fs.readFileSync(state, "utf8");
    const segments = table.rows.get(id)?.handoffSegments;
    assert.ok(segments);
    const opened = opens.length;
    const message = randomUUID();
    const uploads =
      kind === "upload" ? [{ name: "note.txt", data: "aGVsbG8=" }] : [];
    const send = () =>
      sendChatInput(id, "new", uploads, false, { id: message });
    if (reason) {
      await assert.rejects(
        send(),
        {
          status: 409,
          code: reason === full ? "queue-full" : "chat-busy",
          details: { reason, message: reason },
        },
        label,
      );
      assert.equal(opens.length, opened, label);
      assert.equal(nativeOf(id), old, label);
      assert.equal(table.rows.get(id)?.handoffSegments, segments, label);
      assert.equal(fs.readFileSync(state, "utf8"), before, label);
      assert.equal(rows.has(message), false, label);
      for (const row of pick === "same" ? pending.slice(0, 1) : pending) {
        const removed = await requestRoute(
          queueRouter,
          "DELETE",
          "/queue/" + row.id,
          {},
        );
        assert.equal(removed.status, 200, label);
      }
    }
    assert.equal(await send(), "waiting", label);
    assert.equal(opens.length, opened + 1, label);
    assert.equal(table.rows.get(id)?.handoffSegments, segments + 1, label);
    assert.equal(
      table.rows.get(id)?.provider,
      pick === "same" ? "claude" : "codex",
      label,
    );
    assert.notEqual(nativeOf(id), old, label);
    await finish(id);
  }
});

test("a resumed segment anchors before trailing positional events and keeps them on the original page", async () => {
  const { id, file, state } = chat();
  fs.writeFileSync(
    file,
    user("hidden", "restored") + user("stable", "anchor") + user("", "tail"),
  );
  hiddenOf(chatKey(id)).add("hidden");
  await turn(id, "codex", "other");
  await turn(id, "claude", "resumed");
  const stored = JSON.parse(fs.readFileSync(state, "utf8")) as {
    segments: { afterEventId?: string }[];
  };
  assert.equal(stored.segments.at(-1)?.afterEventId, "stable:0");
  hiddenOf(chatKey(id)).clear();
  assert.deepEqual(await timeline(id), [
    "restored",
    "anchor",
    "tail",
    "provider_switch",
    "other",
    "provider_switch",
    "resumed",
  ]);
});

test("a restored Claude line shifts a boundary without revealing or retransmitting the inline block", async () => {
  const { id, file } = chat();
  fs.writeFileSync(file, user("hidden", "restored") + user("stable", "anchor"));
  hiddenOf(chatKey(id)).add("hidden");
  await turn(id, "codex", "other");
  await turn(id, "claude", "resumed");
  hiddenOf(chatKey(id)).clear();
  assert.deepEqual(await timeline(id), [
    "restored",
    "anchor",
    "provider_switch",
    "other",
    "provider_switch",
    "resumed",
  ]);
  await turn(id, "codex", "again");
  assert.doesNotMatch(
    packets.at(-1) ?? "",
    /restored|anchor|other|dispatch-handoff/,
  );
  assert.match(packets.at(-1) ?? "", /resumed/);
});

test("Codex gap fill belongs before the switch and does not expose inline history", async () => {
  const { id, file } = chat("codex");
  fs.writeFileSync(file, codexLine("start"));
  await turn(id, "claude", "middle");
  gap = true;
  inject = false;
  await turn(id, "codex", "end");
  gap = false;
  assert.deepEqual(await timeline(id), [
    "start",
    "late item",
    "provider_switch",
    "middle",
    "provider_switch",
    "end",
  ]);
});

test("failed injection and failed inline sends leave an error and let the old provider resume with only the delta", async () => {
  for (const mode of ["inject", "inline"]) {
    inject = false;
    const { id, file, native } = chat();
    fs.writeFileSync(file, user("x", "original"));
    await pickChatProvider(id, { provider: "codex" });
    injectFails = mode === "inject";
    inlineFails = !injectFails;
    if (injectFails)
      await assert.rejects(sendChatInput(id, "attempt", []), /handoff/);
    else await sendChatInput(id, "attempt", []);
    await finish(id);
    injectFails = false;
    inlineFails = false;
    assert.equal(table.rows.get(id)?.provider, "codex");
    const error = (await chatTranscriptPage(id, { limit: 10 })).events.find(
      (e) => e.type === "error",
    );
    assert.ok(error && error.type === "error" && error.text.length);
    assert.doesNotMatch(error.text, /private failure detail/);
    fs.appendFileSync(
      path.join(codex, nativeOf(id) + ".jsonl"),
      codexLine("delta item"),
    );
    await turn(id, "claude", "back");
    assert.equal(nativeOf(id), native);
    assert.match(prompts.at(-1) ?? "", /delta[\s\S]*delta item/);
    assert.doesNotMatch(
      prompts.at(-1) ?? "",
      /original|dispatch-handoff [^\]]+\][\s\S]*dispatch-handoff [^\]]+\]/,
    );
  }
});

test("a clear after a switch cuts off old context while keeping older pages", async () => {
  const { id, file } = chat("codex");
  fs.writeFileSync(file, codexLine("old"));
  await pickChatProvider(id, { provider: "claude" });
  await sendChatInput(id, "before", []);
  const next = randomUUID();
  fs.writeFileSync(
    path.join(project, next + ".jsonl"),
    clearLine(nativeOf(id)) + user("new", "fresh"),
  );
  clear(next);
  await finish(id);
  assert.deepEqual(await timeline(id), [
    "old",
    "provider_switch",
    "before",
    "context_cleared",
    "fresh",
  ]);
  await turn(id, "codex", "continue");
  assert.match(packets.at(-1) ?? "", /fresh/);
  assert.doesNotMatch(packets.at(-1) ?? "", /old|before/);
});

test("joined pages cross native marks, the window and two dividers", async () => {
  const { id, file } = chat();
  const expected = Array.from({ length: 1250 }, (_, i) => "line " + i);
  fs.writeFileSync(
    file,
    expected.map((text, i) => user("id" + i, text)).join(""),
  );
  await turn(id, "codex", "middle");
  await turn(id, "claude", "last");
  expected.push("provider_switch", "middle", "provider_switch", "last");
  let before: number | undefined;
  const actual: string[] = [];
  for (;;) {
    const page = await chatTranscriptPage(id, { before, limit: 157 });
    assert.ok(page.events.length);
    actual.unshift(
      ...page.events.map((e) => (e.type === "user" ? e.text : e.type)),
    );
    if (!page.hasOlder) break;
    before = page.events[0].seq;
  }
  assert.deepEqual(actual, expected);
});

test("sent files survive a round trip and inline history stays hidden on attached messages", async () => {
  const { id, file } = chat();
  const bytes = Buffer.from("private file bytes");
  const data = bytes.toString("base64");
  uploads.set(chatKey(id), [
    {
      id: randomUUID(),
      name: "one.txt",
      path: "/uploads/one.txt",
      kind: "text",
      mime: "text/plain",
      size: bytes.length,
      sha256: hash("sha256", bytes),
    },
  ]);
  fs.writeFileSync(
    file,
    user("first", "first\n\nAttached files: /uploads/one.txt"),
  );
  const before = await chatTranscriptPage(id, { limit: 10 });
  const first = before.events[0];
  assert.ok(first.type === "user");
  assert.equal(first.text, "first");
  assert.equal(first.attachments?.[0].name, "one.txt");
  await pickChatProvider(id, { provider: "codex" });
  await sendChatInput(id, "second", [{ name: "two.txt", data }]);
  await finish(id);
  const packet = packets.at(-1) ?? "";
  assert.match(packet, /first/);
  assert.doesNotMatch(packet, /one\.txt|Attached files:|private file bytes/);
  await pickChatProvider(id, { provider: "claude" });
  await sendChatInput(id, "third", [{ name: "three.txt", data }]);
  await finish(id);
  assert.match(
    prompts.at(-1) ?? "",
    /dispatch-handoff[\s\S]*second[\s\S]*third/,
  );
  const page = await chatTranscriptPage(id, { limit: 10 });
  assert.deepEqual(
    page.events.map((event) =>
      event.type === "user"
        ? [event.text, event.attachments?.map((file) => file.name)]
        : event.type,
    ),
    [
      ["first", ["one.txt"]],
      "provider_switch",
      ["second", ["two.txt"]],
      "provider_switch",
      ["third", ["three.txt"]],
    ],
  );
});

test("pasted content in history stays hidden when the first Claude message has a file", async () => {
  const { id, file } = chat("codex");
  const history = "<pasted_content>prior text</pasted_content>";
  fs.writeFileSync(file, codexLine(history));
  await pickChatProvider(id, { provider: "claude" });
  await sendChatInput(id, "read this", [
    { name: "note.txt", data: Buffer.from("note").toString("base64") },
  ]);
  await finish(id);
  assert.ok(prompts.at(-1)?.includes(history));
  const page = await chatTranscriptPage(id, { limit: 10 });
  const message = page.events.at(-1);
  assert.ok(message?.type === "user");
  assert.equal(message.text, "read this");
  assert.equal(message.attachments?.[0].name, "note.txt");
  await turn(id, "codex", "continue");
  const packet = packets.at(-1) ?? "";
  assert.match(packet, /read this/);
  assert.doesNotMatch(packet, /prior text|dispatch-handoff/);
});

test("an image-only history entry is scanned by its registered name before switching", async () => {
  const { id, file } = chat();
  const data = "iVBORw0KGgo=";
  uploads.set(chatKey(id), [
    {
      id: randomUUID(),
      name: "ghp_" + "a".repeat(40) + ".png",
      path: "/uploads/safe.png",
      kind: "image",
      mime: "image/png",
      size: 8,
      sha256: hash("sha256", Buffer.from(data, "base64")),
    },
  ]);
  fs.writeFileSync(
    file,
    JSON.stringify({
      type: "user",
      uuid: "image",
      message: {
        content: [{ type: "image", source: { type: "base64", data } }],
      },
    }) + "\n",
  );
  await pickChatProvider(id, { provider: "codex" });
  await assert.rejects(sendChatInput(id, "next", []), /handoff-secret/);
});

test("a provider switch reserves its process slot before the new child opens", async () => {
  setOrchestrationConfig({ linearApiKey: "", chatProcessCap: 1 });
  const { id } = chat();
  await pickChatProvider(id, { provider: "codex" });
  const sending = sendChatInput(id, "go", []);
  await assert.rejects(admitChat(randomUUID(), "claude"), /chat-cap-reached/);
  await sending;
  await finish(id);
});
