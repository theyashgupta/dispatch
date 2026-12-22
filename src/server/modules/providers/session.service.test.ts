import assert from "node:assert/strict";
import test from "node:test";
import { getProvider } from "./providers.service.js";
import { createSessionProvider } from "./session.service.js";
import {
  controlRequestLine,
  toPendingRequest,
  type PendingRequest,
  type StreamExit,
} from "./utils/index.js";

const adapter = getProvider("claude");
const argv = [
  "fake",
  ...adapter.streamArgs,
  "--permission-mode",
  "manual",
  ...adapter.resume("abc"),
];
const env = { CLAUDE_CONFIG_DIR: "/account" };
const turn = {
  model: "old",
  effort: "low",
  permissionPolicy: argv,
};

async function fixture(history = adapter.history) {
  const requests = new Map<string, PendingRequest>();
  const writes: string[] = [];
  let exit!: (value: StreamExit) => void;
  const exited = new Promise<StreamExit>((resolve) => {
    exit = resolve;
  });
  let line!: (value: string) => void;
  const provider = createSessionProvider({
    ...adapter,
    history,
    spawnStream(args, options, receive) {
      assert.deepEqual(args, [
        "fake",
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompt-tool",
        "stdio",
        "--permission-mode",
        "manual",
        "--resume",
        "abc",
      ]);
      assert.deepEqual(options, {
        cwd: "/repo",
        env: { CLAUDE_CONFIG_DIR: "/account" },
      });
      line = receive;
      return {
        write(value) {
          writes.push(value);
        },
        exited,
        stop() {
          exit({ code: 0, signal: null });
          return exited;
        },
      };
    },
  });
  const session = await provider.open({
    argv,
    cwd: "/repo",
    env,
    nativeId: "abc",
    turn,
    lookup: (id) => requests.get(id),
    onAnswered(id) {
      requests.delete(id);
    },
    terminal: {
      path: "fake",
      args: ["--verbose"],
      settingsPath: "settings",
      hooks: null,
      configDir: "/account",
    },
  });
  const reply = (index: number, error?: string) => {
    const { request_id } = JSON.parse(writes[index]) as { request_id: string };
    line(
      JSON.stringify({
        type: "control_response",
        response: { request_id, subtype: error ? "error" : "success", error },
      }),
    );
  };
  const initial = Number(/dispatch-(\d+)/.exec(writes[0])?.[1]);
  assert.ok(initial > 0);
  return { session, writes, exit, line, reply, initial, requests };
}

void test("open preserves the launch and configure cannot override the permission policy", async () => {
  const { session, writes, initial } = await fixture();

  assert.deepEqual(
    await session.configure({
      ...turn,
      effort: null,
      permissionPolicy: [...turn.permissionPolicy],
    }),
    turn,
  );
  assert.deepEqual(
    await session.configure({
      ...turn,
      effort: null,
      permissionPolicy: ["--dangerously-skip-permissions"],
    }),
    turn,
  );
  assert.deepEqual(writes, [
    controlRequestLine(`dispatch-${initial}`, "initialize"),
  ]);
  assert.deepEqual(session.terminal(), {
    argv: ["fake", "--resume", "abc", "--verbose"],
    env,
  });
  await session.close();
});

void test("exit rejects all pending changes and ends the event reader", async () => {
  const { session, writes, exit, line } = await fixture();
  const reader = session.events[Symbol.asyncIterator]();
  const event = reader.next();
  const pending = ["new", "other"].map((model) =>
    assert.rejects(session.configure({ ...turn, model, effort: null }), {
      name: "ConfigureError",
    }),
  );
  assert.equal(writes.length, 3);
  exit({ code: 1, signal: null });
  await Promise.all(pending);
  assert.equal((await event).done, true);
  line('{"type":"system","subtype":"init","session_id":"late"}');
  assert.equal(session.nativeId, "abc");
});

void test("send writes changed options and content in order and waits for model acceptance", async () => {
  const { session, writes, reply, initial } = await fixture();
  const next = { ...turn, model: "new", effort: "high" };
  const sent = session.send("hello", next);
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "new"),
    adapter.send("/effort high"),
    adapter.send("hello"),
  ]);
  reply(1);
  const first = await sent;
  assert.deepEqual(await session.configure({ ...next, effort: null }), next);
  const second = await session.send("again", next);
  assert.notEqual(first.turnId, second.turnId);
  assert.deepEqual(await session.cancel(), {
    stopped: true,
    restoreText: null,
  });
  assert.deepEqual(writes.slice(4), [
    adapter.send("again"),
    adapter.interrupt(`dispatch-${initial + 2}`),
  ]);
  const refused = session.configure({ ...next, model: "bad", effort: null });
  reply(6, "unknown model");
  await assert.rejects(refused, {
    name: "ConfigureError",
    message: "unknown model",
  });
  assert.deepEqual(await session.configure({ ...next, effort: null }), next);
  assert.equal(writes.length, 7);
  await session.close();
});

void test("events start with the reader and track the native id", async () => {
  const { session, line } = await fixture();
  line('{"type":"system","subtype":"init","session_id":"early"}');
  const reader = session.events[Symbol.asyncIterator]();
  const event = reader.next();
  line('{"type":"system","subtype":"init","session_id":"latest"}');
  assert.deepEqual((await event).value, {
    kind: "init",
    sessionId: "latest",
    model: null,
  });
  assert.equal(session.nativeId, "latest");
  await session.close();
  assert.equal((await reader.next()).done, true);
});

void test("history reads the native transcript and keeps mapper state across pages", async () => {
  const { session } = await fixture({
    ...adapter.history,
    resolvePath(input) {
      assert.deepEqual(input, {
        cwd: "/repo",
        configDir: "/account",
        claudeSessionId: "abc",
        exact: true,
      });
      return Promise.resolve("/transcript");
    },
    readFrom(file, offset) {
      assert.equal(file, "/transcript");
      const line = JSON.stringify({
        uuid: String(offset),
        type: "user",
        message: { role: "user", content: "text" },
      });
      return Promise.resolve({
        lines: [line],
        starts: [offset],
        nextOffset: offset + 100,
        size: 200,
        ino: 1,
      });
    },
  });
  const first = await session.history();
  assert.equal(first.events[0].type, "user");
  assert.ok(first.cursor);
  const second = await session.history(first.cursor);
  assert.equal(second.events[0].seq, first.events[0].seq + 1);
  assert.equal(second.cursor, null);
  await session.close();
});

void test("detection leaves the version unknown without running the child", async () => {
  const provider = createSessionProvider({
    ...adapter,
    detect: () => Promise.resolve("/bin/fake"),
  });
  assert.deepEqual(await provider.detect(), {
    state: "available",
    version: null,
    tested: false,
  });
});

void test("the caller removes a request before a second answer in the same tick", async () => {
  const { session, writes, requests } = await fixture();
  const pending = toPendingRequest(
    {
      kind: "request",
      requestId: "r",
      toolName: "Bash",
      input: { command: "ls" },
      suggestions: [],
      description: "",
      toolUseId: "tool",
    },
    "2026-01-01T00:00:00Z",
  );
  requests.set("r", pending);
  const answer = { choice: "allow_once" } as const;
  const first = session.answer("r", answer);
  const second = session.answer("r", answer);
  assert.equal(requests.size, 0);
  assert.deepEqual(writes.slice(1), [adapter.answer(pending, answer)]);
  await assert.rejects(second, {
    name: "NotFoundError",
    message: "unknown-request",
  });
  await first;
  await session.close();
});

void test("two identical model requests before a reply each get a control id", async () => {
  const { session, writes, initial, reply } = await fixture();
  const options = { ...turn, model: "new", effort: null };
  const first = session.configure(options);
  const second = session.configure(options);
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "new"),
    adapter.setModel(`dispatch-${initial + 2}`, "new"),
  ]);
  reply(1, "refused");
  reply(2);
  await assert.rejects(first, { name: "ConfigureError", message: "refused" });
  assert.equal((await second).model, "new");
  await session.close();
});
