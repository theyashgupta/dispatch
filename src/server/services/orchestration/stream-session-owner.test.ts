import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const stream = await import("./stream-session.js");

const script = writeFakeClaudeStream(env.binDir);
after(async () => {
  await stream.stopAllStreams();
  env.cleanup();
});

const CLAUDE_SID = "11111111-1111-4111-8111-111111111111";

void test("a prefixed session uses its own port for records, cost, the claude id and the relaunch", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "owner-"));
  const scenario = path.join(dir, "scenario.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({
      sessionId: CLAUDE_SID,
      startCost: 0.25,
      turns: [[{ type: "text", text: "hi" }]],
    }),
  );
  const launch = {
    argv: fakeStreamArgv(script),
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
    cwd: dir,
  };
  let record = {
    cost: 0,
    claudeSessionId: undefined as string | undefined,
    terminal: false,
    turnLost: false,
  };
  const states: string[] = [];
  const costs: number[] = [];
  const resumes: (string | undefined)[] = [];
  stream.setStreamOwner("review", {
    find: (owner, sessionId) =>
      owner === "o__r__1" && sessionId === "review:o__r__1"
        ? record
        : undefined,
    isStarting: () => false,
    setState: (_o, _s, state) => {
      states.push(state);
      return Promise.resolve();
    },
    addCost: (_o, _s, delta) => {
      costs.push(delta);
      record.cost += delta;
      return Promise.resolve();
    },
    setModelChoice: async () => {},
    setClaudeSessionId: (_o, _s, id) => {
      record = { ...record, claudeSessionId: id };
      return Promise.resolve();
    },
    launch: (_o, _s, resumeId) => {
      resumes.push(resumeId);
      return Promise.resolve(launch);
    },
  });
  const idleAgain = (n: number) =>
    waitFor(
      () => Promise.resolve(states.filter((s) => s === "idle").length >= n),
      5_000,
      `idle ${String(n)}`,
    );

  await stream.startStream("o__r__1", "review:o__r__1", launch, "hello");
  await idleAgain(1);
  assert.equal(record.claudeSessionId, CLAUDE_SID);
  assert.deepEqual(costs, [0.26]);
  assert.equal(stream.streamStatus("o__r__1", "review:o__r__1").alive, true);

  await stream.stopStream("review:o__r__1");
  assert.equal(
    await stream.sendStream("o__r__1", "review:o__r__1", "again"),
    "sent",
  );
  await idleAgain(2);
  assert.deepEqual(resumes, [CLAUDE_SID]);
  assert.deepEqual(costs, [0.26, 0]);

  await stream.stopStream("review:o__r__1");
  record.terminal = true;
  await assert.rejects(stream.sendStream("o__r__1", "review:o__r__1", "x"), {
    name: "ConflictError",
  });
  await assert.rejects(stream.sendStream("other", "review:o__r__1", "x"), {
    name: "NotFoundError",
  });
});
