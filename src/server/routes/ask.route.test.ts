import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { isolateEnv } from "../test-support/fixtures.js";
import { writeStubClaude } from "../test-support/stub-claude.js";

const env = isolateEnv();
writeStubClaude(env.binDir);
const pidFile = path.join(env.root, "stub.pid");
process.env.ASK_STUB_PID = pidFile;

const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { askRouter } = await import("./ask.route.js");
const { httpErrorHandler } = await import("../shared/http/index.js");
const { AskError, stopAskRuns } =
  await import("../services/orchestration/ask.js");

await store.load();
const app = express();
app.use("/api", express.json({ limit: "5mb" }), askRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ask`;
after(() => {
  server.close();
  env.cleanup();
});

beforeEach(() => {
  fs.rmSync(pidFile, { force: true });
});

/**
 * Post one body to `POST /api/ask` and return the status and the exact body text.
 */
async function call(
  body: unknown,
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  return { status: res.status, text: await res.text() };
}

/**
 * Tell if a process id is still running.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Poll a check every 50 ms until it is true or the time runs out.
 */
async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}

/**
 * Start a request on the sleeping stub and return its pending result and the stub pid.
 */
async function startSleeping(
  signal?: AbortSignal,
): Promise<{
  pending: Promise<{ status: number; text: string } | null>;
  pid: number;
}> {
  process.env.ASK_STUB_MODE = "sleep";
  const pending = call({ question: "slow", history: [] }, signal).catch(
    () => null,
  );
  assert.ok(await waitFor(() => fs.existsSync(pidFile), 5000));
  return { pending, pid: Number(fs.readFileSync(pidFile, "utf8").trim()) };
}

const INVALID = '{"error":"invalid ask"}';

const CASES: [
  name: string,
  mode: string,
  body: unknown,
  status: number,
  text: string,
][] = [
  [
    "an answer",
    "answer",
    { question: "q", history: [] },
    200,
    '{"answer":"Stub answer: LOCAL-921"}',
  ],
  [
    "a trimmed question with turns",
    "answer",
    {
      question: "  q  ",
      history: [
        { role: "user", text: "t" },
        { role: "assistant", text: "a" },
      ],
    },
    200,
    '{"answer":"Stub answer: LOCAL-921"}',
  ],
  ["no body", "answer", undefined, 400, INVALID],
  ["an array body", "answer", [], 400, INVALID],
  [
    "an empty question",
    "answer",
    { question: "   ", history: [] },
    400,
    INVALID,
  ],
  [
    "a 2001 character question",
    "answer",
    { question: "q".repeat(2001), history: [] },
    400,
    INVALID,
  ],
  ["a missing history", "answer", { question: "q" }, 400, INVALID],
  [
    "21 turns",
    "answer",
    {
      question: "q",
      history: Array.from({ length: 21 }, () => ({ role: "user", text: "t" })),
    },
    400,
    INVALID,
  ],
  [
    "a bad role",
    "answer",
    { question: "q", history: [{ role: "system", text: "t" }] },
    400,
    INVALID,
  ],
  [
    "an 8001 character turn",
    "answer",
    { question: "q", history: [{ role: "user", text: "t".repeat(8001) }] },
    400,
    INVALID,
  ],
  [
    "a failing CLI",
    "fail",
    { question: "q", history: [] },
    502,
    '{"error":"ask-failed"}',
  ],
  [
    "an empty answer",
    "empty",
    { question: "q", history: [] },
    502,
    '{"error":"ask-failed"}',
  ],
];

for (const [name, mode, body, status, text] of CASES) {
  void test(`contract: ${name} answers ${status} ${text}`, async (t) => {
    t.mock.method(console, "error", () => undefined);
    process.env.ASK_STUB_MODE = mode;
    assert.deepEqual(await call(body), { status, text });
  });
}

void test("contract: a second request while one runs answers 409", async () => {
  const controller = new AbortController();
  const { pending, pid } = await startSleeping(controller.signal);
  assert.deepEqual(await call({ question: "second", history: [] }), {
    status: 409,
    text: '{"error":"ask-in-progress"}',
  });
  controller.abort();
  await pending;
  assert.ok(await waitFor(() => !alive(pid), 6000));
  await new Promise((r) => setTimeout(r, 300));
});

void test("contract: an Ask timeout answers 504", async (t) => {
  t.mock.method(console, "error", () => undefined);
  t.mock.method(store, "snapshot", () => {
    throw new AskError("timeout");
  });
  assert.deepEqual(await call({ question: "q", history: [] }), {
    status: 504,
    text: '{"error":"ask-timeout"}',
  });
});

void test("contract: stopAskRuns ends a running child, the request answers 502 and later questions fail", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const { pending, pid } = await startSleeping();
  stopAskRuns();
  assert.deepEqual(await pending, {
    status: 502,
    text: '{"error":"ask-failed"}',
  });
  assert.ok(await waitFor(() => !alive(pid), 6000), "stub still running");
  process.env.ASK_STUB_MODE = "answer";
  assert.deepEqual(await call({ question: "after stop", history: [] }), {
    status: 502,
    text: '{"error":"ask-failed"}',
  });
});
