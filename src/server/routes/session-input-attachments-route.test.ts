import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { installFakeTmux } from "../test-support/fake-tmux.js";
import { isolateEnv } from "../test-support/fixtures.js";
import type { Card, Session } from "../../shared/types.js";

const env = isolateEnv();
installFakeTmux(env);
const express = (await import("express")).default;
const { setBoardRepository } = await import("../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../test-support/fake-board-repository.js");
const { getProvider } = await import("../modules/providers/index.js");
const { resumeTools } =
  await import("../services/orchestration/resume-session.js");
const { sessionStreamRouter } = await import("./session-stream.route.js");
const { sessionInputRouter, inputBodySchema } =
  await import("./session-input.route.js");
const { sessionTools, cardInputBusy } =
  await import("../services/orchestration/session-input.js");

const root = fs.realpathSync(env.root);
const cards = new Map<string, Card>();
const repository = fakeBoardRepository({ getCard: (id) => cards.get(id) });
setBoardRepository(repository);
const typed: string[] = [];
sessionTools.send = (_card, _session, text) => {
  typed.push(text);
  return Promise.resolve("confirmed");
};
const written: unknown[] = [];
sessionTools.sendStream = (_cardId, _sessionId, content) => {
  written.push(content);
  return Promise.resolve("sent");
};
sessionTools.streamStatus = () =>
  ({ requests: [] }) as unknown as ReturnType<typeof sessionTools.streamStatus>;

const app = express();
app.use(
  "/api",
  express.json({ limit: "20mb" }),
  sessionInputRouter,
  sessionStreamRouter,
);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

async function post(cardId: string, body: unknown) {
  const res = await fetch(`${base}/sessions/${cardId}/input`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const TEXT = Buffer.from("hello").toString("base64");
cards.set("C-term", {
  id: "C-term",
  activeSessionId: "s1",
  sessions: [{ id: "s1", tmuxSession: "dsp-C", workspacePath: root }],
} as unknown as Card);
cards.set("C-stream", {
  id: "C-stream",
  activeSessionId: "s1",
  sessions: [{ id: "s1", runtime: "stream", workspacePath: root }],
} as unknown as Card);

void test("a terminal input with only attachments types the saved paths", async () => {
  typed.length = 0;
  const reply = await post("C-term", {
    text: "",
    attachments: [{ name: "notes.txt", data: TEXT }],
  });
  assert.deepEqual([reply.status, reply.body], [200, { result: "confirmed" }]);
  assert.match(
    typed[0] ?? "",
    new RegExp(
      `^Attached files: ${path.join(root, ".dispatch-uploads")}/[0-9a-f]{12}-notes\\.txt$`,
    ),
  );
});

void test("a stream input sends an image as a content block", async () => {
  written.length = 0;
  const reply = await post("C-stream", {
    text: "what is this",
    attachments: [{ name: "shot.png", data: PNG.toString("base64") }],
  });
  assert.deepEqual([reply.status, reply.body], [200, { result: "confirmed" }]);
  assert.deepEqual(written[0], [
    { type: "text", text: "what is this" },
    {
      type: "image",
      source: {
        type: "base64",
        media_type: "image/png",
        data: PNG.toString("base64"),
      },
    },
  ]);
});

void test("bad attachment bodies are 400 invalid-attachment, with the rule and reason when a rule broke", async () => {
  typed.length = 0;
  const many = await post("C-term", {
    text: "x",
    attachments: Array.from({ length: 101 }, () => ({
      name: "a.txt",
      data: TEXT,
    })),
  });
  assert.equal(many.status, 400);
  assert.equal(many.body.error, "invalid-attachment");
  assert.equal(many.body.rule, undefined, "the schema refuses the count");
  const binary = await post("C-term", {
    text: "x",
    attachments: [{ name: "x.txt", data: "" }],
  });
  assert.deepEqual(
    [binary.status, binary.body.error, binary.body.rule, binary.body.file],
    [400, "invalid-attachment", "type", "x.txt"],
  );
  for (const attachments of [
    "x",
    [{ name: "a.txt" }],
    [{ name: "a", data: TEXT, uploadId: "one" }],
    [{ name: "", data: TEXT }],
    [{ name: "a.txt", data: TEXT, mime: "text/plain" }],
  ]) {
    const reply = await post("C-term", { text: "x", attachments });
    assert.deepEqual(
      [reply.status, reply.body.error],
      [400, "invalid-attachment"],
      JSON.stringify(attachments),
    );
  }
  for (const body of [{ text: "" }, { text: "", attachments: [] }]) {
    const reply = await post("C-term", body);
    assert.deepEqual([reply.status, reply.body.error], [400, "invalid-text"]);
  }
  assert.deepEqual(typed, []);
});

function setup(t: TestContext, stream: boolean, switchAtLock = false) {
  const session = {
    id: "a",
    state: stream ? "idle" : "released",
    claudeSessionId: "saved",
    ...(stream ? { runtime: "stream" } : { tmuxSession: "pane" }),
  } as Session;
  const card = {
    id: "c",
    activeSessionId: "a",
    sessions: [session],
    ...(stream ? { sessionRuntime: "stream" } : { tmuxSession: "pane" }),
  } as Card;
  t.after(() => setBoardRepository(repository));
  setBoardRepository(
    fakeBoardRepository({
      getCard: () =>
        switchAtLock && cardInputBusy()
          ? { ...card, activeSessionId: "b" }
          : card,
      isStarting: () => false,
      isCleaningUp: () => false,
      getBoard: () => undefined,
      setStatusReason: () => Promise.resolve(),
      setSessionStateIfSession: (_, id, state) => {
        assert.equal(id, "a");
        session.state = state;
        return Promise.resolve(true);
      },
      appendOrchestrationEvent: (event) => ({ ...event, id: 1 }),
    }),
  );
  t.mock.method(resumeTools, "memoryCheck", () => ({ ok: true }));
  const resume = t.mock.method(resumeTools, "runClaude", () =>
    Promise.resolve("launched"),
  );
  const capture = t.mock.method(
    getProvider("claude").pane,
    "captureForInput",
    () => Promise.resolve({ pane: "ready" }),
  );
  const keys = t.mock.method(sessionTools, "send", () =>
    Promise.resolve("confirmed"),
  );
  const write = t.mock.method(sessionTools, "sendStream", () =>
    Promise.resolve("sent"),
  );
  return () =>
    [resume, capture, keys, write].map((call) => call.mock.callCount());
}

const refused = { status: 409, body: { error: "session-changed" } };
const accepted = { status: 200, body: { result: "confirmed" } };
const send = (sessionId?: string) =>
  post("c", {
    text: "hello",
    ...(sessionId ? { sessionId } : {}),
  });

for (const stream of [true, false]) {
  test(
    (stream ? "stream" : "parked terminal") +
      " input checks the session before resume and delivery",
    async (t) => {
      const calls = setup(t, stream);
      assert.deepEqual(await send("b"), refused);
      assert.deepEqual(calls(), [0, 0, 0, 0]);
      assert.deepEqual(await send("a"), accepted);
      assert.deepEqual(await send(), accepted);
      assert.deepEqual(calls(), stream ? [0, 0, 0, 2] : [1, 2, 2, 0]);
      assert.equal(
        inputBodySchema.safeParse({ text: "hello", sessionId: "a" }).success,
        false,
      );
    },
  );
}

test("input checks the current card again while busy", async (t) => {
  const calls = setup(t, true, true);
  assert.deepEqual(await send("a"), refused);
  assert.deepEqual(calls(), [0, 0, 0, 0]);
});

test("Stop checks the session and accepts a bodyless request", async (t) => {
  setup(t, true);
  const stop = async (body?: unknown) => {
    const res = await fetch(`${base}/sessions/c/stream/interrupt`, {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  assert.deepEqual(await stop({ sessionId: "b" }), refused);
  const idle = { status: 200, body: { stopped: false, restoreText: null } };
  assert.deepEqual(await stop({ sessionId: "a" }), idle);
  assert.deepEqual(await stop(), idle);
});

test("a staged file from an earlier process can be sent twice until expiry", async () => {
  const uploadId = "a".repeat(32);
  const dir = path.join(env.dispatchDir, "chat-uploads");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, uploadId);
  fs.writeFileSync(file, Buffer.from([0, 1]), { mode: 0o600 });
  const body = { text: "", attachments: [{ name: "archive.zip", uploadId }] };
  for (let i = 0; i < 2; i++) {
    assert.equal((await post("C-term", body)).status, 200);
    assert.match(typed.at(-1) ?? "", /archive\.zip$/);
  }
  for (const [name, clean] of [
    ["../bad", "bad"],
    ["a..b", "a.b"],
    ["a\tb", "ab"],
    ["wait...what.txt", "wait.what.txt"],
  ]) {
    const unsafe = await post("C-term", {
      text: "",
      attachments: [{ name, uploadId }],
    });
    assert.equal(unsafe.status, 200);
    assert.ok(typed.at(-1)?.endsWith("-" + clean));
  }
  for (const id of ["../bad", "c".repeat(32)]) {
    const unknown = await post("C-term", {
      text: "",
      attachments: [{ name: "file", uploadId: id }],
    });
    assert.equal(unknown.status, 400);
    assert.match(
      typeof unknown.body.reason === "string" ? unknown.body.reason : "",
      /retry the upload/i,
    );
  }
  fs.utimesSync(file, 1, 1);
  const failed = await post("C-term", body);
  assert.equal(failed.status, 400);
  assert.match(
    typeof failed.body.reason === "string" ? failed.body.reason : "",
    /retry the upload/i,
  );
});

test("F1 rejects repeated ids and a combined size above 500 MiB", async (t) => {
  const dir = path.join(env.dispatchDir, "chat-uploads");
  fs.mkdirSync(dir, { recursive: true });
  const attachments = Array.from({ length: 11 }, () => ({
    name: "data",
    uploadId: crypto.randomUUID().replaceAll("-", ""),
  }));
  for (const ref of attachments) {
    const file = path.join(dir, ref.uploadId);
    fs.writeFileSync(file, "x");
    t.after(() => fs.rmSync(file, { force: true }));
  }
  const repeated = await post("C-term", {
    text: "",
    attachments: [attachments[0], attachments[0]],
  });
  assert.equal(repeated.status, 400);
  assert.match(
    typeof repeated.body.reason === "string" ? repeated.body.reason : "",
    /duplicate/i,
  );
  for (const ref of attachments)
    fs.truncateSync(path.join(dir, ref.uploadId), 50 * 1024 * 1024);
  const large = await post("C-term", { text: "", attachments });
  assert.equal(large.status, 400);
  assert.match(
    typeof large.body.reason === "string" ? large.body.reason : "",
    /500 MiB/,
  );
});

test("F7 reports every unavailable id in one response", async () => {
  const ids = ["3".repeat(32), "4".repeat(32)];
  const result = await post("C-term", {
    text: "",
    attachments: ids.map((uploadId) => ({ uploadId, name: "x" })),
  });
  assert.equal(result.status, 400);
  assert.deepEqual(result.body.expiredUploadIds, ids);
});
