import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, spawnPiped } from "../shared/exec/index.js";
import { writeFakeClaudeStream } from "./fake-claude-stream.js";

void test("clear announces a distinct conversation id before the new session init", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-clear-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const scenario = path.join(dir, "scenario.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ sessionId: "old", clearIds: ["next"], projectsDir: dir }),
  );
  const { stdout } = await run(process.execPath, [writeFakeClaudeStream(dir)], {
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
    input:
      JSON.stringify({ type: "user", message: { content: "/clear" } }) + "\n",
  });
  const parse = (line: string) => JSON.parse(line) as Record<string, unknown>;
  const [, reset, init, result] = stdout.trim().split("\n").map(parse);
  assert.equal(reset.type, "conversation_reset");
  assert.equal(reset.trigger, "clear");
  assert.equal(reset.session_id, "old");
  assert.equal(typeof reset.new_conversation_id, "string");
  assert.notEqual(reset.new_conversation_id, "next");
  assert.equal(init.subtype, "init");
  assert.equal(init.session_id, "next");
  assert.equal(result.type, "result");
  const link = parse(
    fs.readFileSync(path.join(dir, "next.jsonl"), "utf8").split("\n")[0],
  );
  assert.equal(link.type, "derived-from");
  assert.equal(link.sessionId, "next");
  assert.deepEqual(link.sessions, [
    { type: "claude_code_session", id: "old", via: "clear" },
  ]);
});

void test("a normal stream exit logs one exit for the launched child", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-exit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const scenario = path.join(dir, "scenario.json");
  const log = path.join(dir, "stream.log");
  fs.writeFileSync(scenario, "{}");
  await run(process.execPath, [writeFakeClaudeStream(dir)], {
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario, FAKE_CLAUDE_STREAM_LOG: log },
    input: "",
  });
  const lines = fs.readFileSync(log, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  const launch = JSON.parse(lines[0]) as { pid: number };
  const exit = JSON.parse(lines[1]) as { time: number };
  assert.ok(Number.isInteger(exit.time));
  assert.deepEqual(exit, {
    pid: launch.pid,
    code: 0,
    signal: null,
    time: exit.time,
  });
});

void test("a file releases a waiting turn and an interrupt ends the next wait", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-wait-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const scenario = path.join(dir, "scenario.json");
  const file = path.join(dir, "release");
  fs.writeFileSync(
    scenario,
    JSON.stringify({
      turns: [
        [
          { type: "wait", file },
          { type: "text", text: "released" },
        ],
        [{ type: "wait", file: path.join(dir, "closed") }],
      ],
    }),
  );
  const child = spawnPiped(process.execPath, [writeFakeClaudeStream(dir)], {
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
  });
  const { stdin, stdout } = child;
  assert.ok(stdin && stdout);
  const closed = once(child, "close");
  t.after(async () => {
    stdin.end();
    await closed;
  });
  const lines = createInterface({ input: stdout })[Symbol.asyncIterator]();
  async function next() {
    const line = await lines.next();
    assert.ok(!line.done);
    return JSON.parse(line.value) as { type: string; subtype?: string };
  }
  const send = (frame: object) => stdin.write(JSON.stringify(frame) + "\n");
  const user = { type: "user", message: { content: "go" } };
  send(user);
  send({
    type: "control_request",
    request_id: "probe",
    request: { subtype: "initialize" },
  });
  assert.equal((await next()).subtype, "init");
  assert.equal((await next()).type, "control_response");
  fs.writeFileSync(file, "");
  assert.equal((await next()).type, "assistant");
  assert.equal((await next()).subtype, "success");
  send(user);
  send({
    type: "control_request",
    request_id: "stop",
    request: { subtype: "interrupt" },
  });
  assert.equal((await next()).type, "control_response");
  assert.equal((await next()).subtype, "error_during_execution");
});
