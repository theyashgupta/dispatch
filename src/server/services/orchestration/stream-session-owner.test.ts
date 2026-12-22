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
    provider: "claude",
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
    setContextMax: () => Promise.resolve(),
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

void test("an exit after which the owner ended the work shows the owner's notice, not the kickoff", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "ended-"));
  const scenario = path.join(dir, "scenario.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ turns: [[{ type: "crash", code: 137 }]] }),
  );
  const launch = {
    argv: fakeStreamArgv(script),
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
    cwd: dir,
  };
  const ENDED =
    "Claude stopped before this run finished. Run the review again.";
  const record: {
    cost: number;
    provider: string;
    terminal: boolean;
    turnLost: boolean;
    endedNotice?: string;
  } = { cost: 0, provider: "claude", terminal: false, turnLost: false };
  stream.setStreamOwner("review", {
    find: (owner) => (owner === "o__r__2" ? record : undefined),
    isStarting: () => false,
    setState: async () => {},
    addCost: async () => {},
    setContextMax: () => Promise.resolve(),
    setModelChoice: async () => {},
    exited: (_o, _s, midTurn) => {
      if (midTurn) record.endedNotice = ENDED;
      return Promise.resolve();
    },
    launch: () => Promise.resolve(launch),
  });

  await stream.startStream(
    "o__r__2",
    "review:o__r__2",
    launch,
    "Review this pull request.",
  );
  await waitFor(
    () =>
      Promise.resolve(!stream.streamStatus("o__r__2", "review:o__r__2").alive),
    5_000,
    "child gone",
  );
  const { notice } = stream.streamStatus("o__r__2", "review:o__r__2");
  assert.equal(notice, ENDED);
  assert.doesNotMatch(notice ?? "", /Review this pull request/);
});

void test("the owner's ended notice replaces only the exit notice, not a later cap stop of a resumed process", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "ended-cap-"));
  const scenarios = [
    { turns: [[{ type: "crash", code: 137 }]] },
    {
      turns: [[{ type: "result", subtype: "error_max_budget_usd", cost: 1 }]],
    },
  ].map((body, i) => {
    const file = path.join(dir, `scenario-${String(i)}.json`);
    fs.writeFileSync(file, JSON.stringify(body));
    return file;
  });
  const launchOf = (i: number) => ({
    argv: fakeStreamArgv(script),
    env: { FAKE_CLAUDE_STREAM_SCENARIO: scenarios[i] },
    cwd: dir,
  });
  const ENDED =
    "Claude stopped before this run finished. Run the review again.";
  const record: {
    cost: number;
    provider: string;
    terminal: boolean;
    turnLost: boolean;
    endedNotice?: string;
  } = { cost: 0, provider: "claude", terminal: false, turnLost: false };
  const KEY = "review:o__r__3";
  stream.setStreamOwner("review", {
    find: (owner) => (owner === "o__r__3" ? record : undefined),
    isStarting: () => false,
    setState: async () => {},
    addCost: async () => {},
    setContextMax: () => Promise.resolve(),
    setModelChoice: async () => {},
    budgetEnded: () => stream.stopStream(KEY, "spend cap"),
    exited: (_o, _s, midTurn) => {
      if (midTurn) record.endedNotice = ENDED;
      return Promise.resolve();
    },
    launch: () => Promise.resolve(launchOf(1)),
  });

  await stream.startStream("o__r__3", KEY, launchOf(0), "Review it.");
  await waitFor(
    () => Promise.resolve(!stream.streamStatus("o__r__3", KEY).alive),
    5_000,
    "first child gone",
  );
  assert.equal(stream.streamStatus("o__r__3", KEY).notice, ENDED);
  await stream.sendStream("o__r__3", KEY, "Go on.");
  await waitFor(
    () =>
      Promise.resolve(
        !stream.streamStatus("o__r__3", KEY).alive &&
          /spend cap/.test(stream.streamStatus("o__r__3", KEY).notice ?? ""),
      ),
    5_000,
    "resumed child capped",
  );
});

void test("after the shutdown stop a late start is refused and spawns no child", async () => {
  const pidFile = path.join(env.root, "late.pid");
  const launch = {
    argv: ["/bin/sh", "-c", `echo $$ > "${pidFile}"; exec /bin/sleep 60`],
    env: {},
    cwd: env.root,
  };
  stream.setStreamOwner("late", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    setState: () => Promise.resolve(),
    addCost: () => Promise.resolve(),
    setContextMax: () => Promise.resolve(),
    setModelChoice: () => Promise.resolve(),
    setClaudeSessionId: () => Promise.resolve(),
    launch: () => Promise.resolve(launch),
  });
  await stream.stopAllStreams();
  await assert.rejects(
    stream.startStream("x", "late:x", launch, "hello"),
    /session-busy/,
  );
  assert.equal(fs.existsSync(pidFile), false);
});
