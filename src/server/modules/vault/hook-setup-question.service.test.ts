import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { text } from "node:stream/consumers";
import type { Card } from "../../../shared/types.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { installHookArtifacts } = await import("./hook-setup.service.js");
const { run, spawnPiped } = await import("../../shared/exec/index.js");
const { QUESTION_HOOK_SCRIPT_PATH } =
  await import("../../shared/config/index.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { registerHookToken } =
  await import("../../services/orchestration/hook-tokens.js");
const {
  answerQuestion,
  dropQuestions,
  questionOpen,
  questionsRouter,
  releaseQuestion,
  withHeldQuestions,
} = await import("../questions/index.js");
after(() => env.cleanup());

const TOKEN = "token-of-the-question-test";
const S = "s1";
const ID = "hook:toolu_1";
const ALLOW =
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","updatedInput":{}}}';
const QUESTION = 'A "quoted" 100% \\n back\\slash, é 漢字\nsecond line';
const INPUT = {
  questions: [{ question: QUESTION, options: [{ label: "A" }] }],
};
const PAYLOAD = JSON.stringify({
  hook_event_name: "PreToolUse",
  session_id: "ignored",
  tool_name: "AskUserQuestion",
  tool_use_id: "toolu_1",
  tool_input: INPUT,
});

setBoardRepository(
  fakeBoardRepository({
    getCard: (id) =>
      ({
        id,
        activeSessionId: S,
        sessions: [{ id: S, tmuxSession: "dsp-1" }],
      }) as unknown as Card,
    flipBack: () => Promise.resolve(true),
    clearNotice: () => Promise.resolve(),
    clearLastMarker: () => Promise.resolve(),
  }),
);
registerHookToken(TOKEN, "c1", S);
await installHookArtifacts("accept");

const clock = path.join(env.root, "clock");
const fakeBin = path.join(env.root, "fake-time");
fs.mkdirSync(fakeBin);
fs.writeFileSync(path.join(fakeBin, "date"), `#!/bin/sh\ncat '${clock}'\n`, {
  mode: 0o755,
});
fs.writeFileSync(
  path.join(fakeBin, "sleep"),
  `#!/bin/sh\necho $(($(cat '${clock}') + $1)) > '${clock}'\nexec /bin/sleep 0.02\n`,
  { mode: 0o755 },
);

const now = () => Number(fs.readFileSync(clock, "utf8"));
const pass = (seconds: number) =>
  fs.writeFileSync(clock, String(now() + seconds));

/** Start the installed script with a fake clock, so a wait of 60 s takes no real time. */
function startScript(
  t: TestContext,
  port: number,
  over: Record<string, string> = {},
) {
  fs.writeFileSync(clock, "1000");
  const child = spawnPiped(QUESTION_HOOK_SCRIPT_PATH, [], {
    replaceEnv: true,
    env: {
      PATH: `${fakeBin}:/usr/bin:/bin`,
      HOME: env.home,
      http_proxy: "http://127.0.0.1:1",
      DISPATCH_HOOK_PORT: String(port),
      DISPATCH_HOOK_TOKEN: TOKEN,
      DISPATCH_CARD_ID: "c1",
      ...over,
    },
  });
  t.after(() => child.kill("SIGKILL"));
  const exit = new Promise<number | null>((resolve) =>
    child.once("close", resolve),
  );
  const out = Promise.all([text(child.stdout!), text(child.stderr!), exit]);
  child.stdin!.on("error", () => undefined);
  child.stdin!.end(PAYLOAD);
  return {
    pid: child.pid!,
    done: out.then(([stdout, stderr, code]) => ({ stdout, stderr, code })),
  };
}

const SILENT = { stdout: "", stderr: "", code: 0 };

async function listen(
  t: TestContext,
  handler: http.RequestListener,
  port = 0,
): Promise<{ port: number; stop: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
  const stop = async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  };
  t.after(stop);
  return { port: (server.address() as AddressInfo).port, stop };
}

/** The real question route on a port of its own. */
function dispatchServer(t: TestContext, port = 0) {
  const app = express();
  app.use("/api", express.json(), questionsRouter);
  t.after(() => dropQuestions(S));
  return listen(t, app, port);
}

const held = (open = true) =>
  waitFor(
    () => Promise.resolve(questionOpen(S) === open),
    10_000,
    `question open ${String(open)}`,
  );

void test("the script prints the allow reply with the same input and the answer", async (t) => {
  const { port } = await dispatchServer(t);
  const script = startScript(t, port);
  await held();
  const status = withHeldQuestions(S, {
    alive: true,
    turn: "idle",
    queued: 0,
    requests: [],
    terminal: true,
    notice: null,
    unsent: null,
  });
  assert.equal(status.requests[0]?.questions?.[0]?.question, QUESTION);
  await answerQuestion(S, ID, {
    choice: "answer",
    answers: { [QUESTION]: 'B "free" \\ text' },
  });
  const { stdout, stderr, code } = await script.done;
  assert.deepEqual(JSON.parse(stdout), {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { ...INPUT, answers: { [QUESTION]: 'B "free" \\ text' } },
    },
  });
  assert.deepEqual({ stderr, code }, { stderr: "", code: 0 });
});

void test("the script prints the deny reply with the reason", async (t) => {
  const { port } = await dispatchServer(t);
  const script = startScript(t, port);
  await held();
  await answerQuestion(S, ID, { choice: "deny", message: "Not now" });
  assert.deepEqual(JSON.parse((await script.done).stdout), {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Not now",
    },
  });
});

void test("a server restart in the wait keeps one question, and the answer after it reaches Claude", async (t) => {
  const first = await dispatchServer(t);
  const script = startScript(t, first.port);
  await held();
  pass(3600);
  await first.stop();
  await held(false);
  await dispatchServer(t, first.port);
  await held();
  await answerQuestion(S, ID, {
    choice: "answer",
    answers: { [QUESTION]: "A" },
  });
  assert.match((await script.done).stdout, /"permissionDecision":"allow"/);
  assert.equal(questionOpen(S), false);
});

void test("the script posts the same bytes after each lost connection", async (t) => {
  const bodies: string[] = [];
  const { port } = await listen(t, (req, res) => {
    void text(req).then((body) => {
      bodies.push(body);
      if (bodies.length < 3) req.socket.destroy();
      else res.end(ALLOW);
    });
  });
  const { stdout } = await startScript(t, port).done;
  assert.deepEqual(bodies, [PAYLOAD, PAYLOAD, PAYLOAD]);
  assert.equal(stdout, `${ALLOW}\n`);
});

void test("a server that is down at the start ends the script at once with no output", async (t) => {
  const gone = await listen(t, () => undefined);
  await gone.stop();
  assert.deepEqual(await startScript(t, gone.port).done, SILENT);
  assert.equal(now(), 1000);
});

void test("a server that goes away after a connection ends the script after 60 s with no output, and not before", async (t) => {
  const { port, stop } = await listen(t, (req) => {
    req.socket.destroy();
    void stop();
  });
  assert.deepEqual(await startScript(t, port).done, SILENT);
  assert.equal(now(), 1060);
});

void test("the 60 s start again when a held connection is lost", async (t) => {
  const { port, stop } = await listen(t, () => {
    pass(7200);
    void stop();
  });
  assert.deepEqual(await startScript(t, port).done, SILENT);
  assert.equal(now(), 1000 + 7200 + 60);
});

void test("a release ends the script with no output", async (t) => {
  const { port } = await dispatchServer(t);
  const script = startScript(t, port);
  await held();
  releaseQuestion(S, ID);
  assert.deepEqual(await script.done, SILENT);
});

void test("an unknown token ends the script at once with no output and holds nothing", async (t) => {
  const { port } = await dispatchServer(t);
  const { done } = startScript(t, port, { DISPATCH_HOOK_TOKEN: "unknown" });
  assert.deepEqual(await done, SILENT);
  assert.equal(now(), 1000);
  assert.equal(questionOpen(S), false);
});

for (const name of [
  "DISPATCH_HOOK_PORT",
  "DISPATCH_HOOK_TOKEN",
  "DISPATCH_CARD_ID",
]) {
  void test(`the script does nothing without ${name}`, async (t) => {
    let posts = 0;
    const { port } = await listen(t, (_req, res) => {
      posts += 1;
      res.end(ALLOW);
    });
    assert.deepEqual(await startScript(t, port, { [name]: "" }).done, SILENT);
    assert.equal(posts, 0);
  });
}

for (const [label, status, body] of [
  ["an HTML page", 200, "<!doctype html>"],
  ["other JSON", 200, '{"ok":true}'],
  ["half a reply", 200, ALLOW.slice(0, -5)],
  ["a server error with a valid body", 500, ALLOW],
  ["no content", 204, ""],
] as const) {
  void test(`${label} is never printed`, async (t) => {
    const { port } = await listen(t, (_req, res) => {
      res.statusCode = status;
      res.end(body);
    });
    assert.deepEqual(await startScript(t, port).done, SILENT);
  });
}

/** The process ids of a script and of every process under it. */
async function tree(pid: number): Promise<number[]> {
  const { stdout } = await run("pgrep", ["-P", String(pid)]).catch(() => ({
    stdout: "",
  }));
  const children = stdout.split("\n").filter(Boolean).map(Number);
  return [pid, ...(await Promise.all(children.map(tree))).flat()];
}

void test("a script killed at its time limit prints nothing and its question closes", async (t) => {
  const { port } = await dispatchServer(t);
  const script = startScript(t, port);
  await held();
  for (const pid of await tree(script.pid)) process.kill(pid, "SIGKILL");
  assert.equal((await script.done).stdout, "");
  await held(false);
});

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  void test(
    `a ${signal} to the script alone closes its question`,
    { timeout: 20_000 },
    async (t) => {
      const { port } = await dispatchServer(t);
      const script = startScript(t, port);
      await held();
      process.kill(script.pid, signal);
      assert.equal((await script.done).stdout, "");
      await held(false);
    },
  );
}

void test("no process of the wait shows the token in its arguments", async (t) => {
  const { port } = await dispatchServer(t);
  const script = startScript(t, port);
  await held();
  const pids = await tree(script.pid);
  const { stdout } = await run("ps", ["-o", "args=", "-p", pids.join(",")]);
  assert.match(stdout, /curl/);
  assert.equal(stdout.includes(TOKEN), false);
  releaseQuestion(S, ID);
  await script.done;
});

void test("a retry keeps one hold header and SIGTERM exits silently", async (t) => {
  const dir = fs.mkdtempSync(path.join(env.root, "curl-"));
  const log = path.join(dir, "headers");
  fs.writeFileSync(
    path.join(dir, "curl"),
    `#!/bin/sh
cat >/dev/null
if [ ! -f "${log}" ]; then
  cat <&3 >"${log}"
  exit 52
fi
cat <&3 >>"${log}"
exec /bin/sleep 10
`,
    { mode: 0o755 },
  );
  const script = startScript(t, 1, { PATH: `${dir}:${fakeBin}:/usr/bin:/bin` });
  await waitFor(
    () =>
      Promise.resolve(
        fs.existsSync(log) &&
          fs.readFileSync(log, "utf8").split(TOKEN).length === 3,
      ),
    3000,
    "second attempt",
  );
  process.kill(script.pid, "SIGTERM");
  assert.deepEqual(await script.done, SILENT);
  const headers = fs
    .readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.includes("x-dispatch-hold"));
  assert.deepEqual(
    headers,
    Array(2).fill(`header = "x-dispatch-hold: ${script.pid}-1000"`),
  );
});
