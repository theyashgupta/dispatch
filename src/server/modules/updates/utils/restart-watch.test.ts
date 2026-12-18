import test from "node:test";
import assert from "node:assert/strict";
import { watchRestart } from "./restart-watch.js";

test("wait for exit and confirmed boot or restore only a valid version", async () => {
  for (const from of ["4.17.0", "bad@tag", "4.16.0"]) {
    let elapsed = 0;
    const installs: string[] = [];
    const ok = from === "4.17.0";
    const outcome = await watchRestart({
      heartbeat: () => {},
      command: () => Promise.resolve(""),
      replacementPid: () => undefined,
      terminate: () => assert.fail("unexpected signal"),
      from,
      to: "4.18.0",
      alive: () => elapsed < 4000,
      booted: () => ok && elapsed >= 6000,
      sleep: (ms) => {
        elapsed += ms;
        return Promise.resolve();
      },
      now: () => elapsed,
      install: (version) => {
        installs.push(version);
        return Promise.resolve(true);
      },
    });
    assert.equal(outcome.ok, ok);
    assert.equal(elapsed, ok ? 6000 : 124000);
    assert.deepEqual(installs, from === "4.16.0" ? [from] : []);
    if (!outcome.ok) assert.equal(outcome.error, "start-failed");
  }
});

test("a successful rollback stops the hung replacement and retains the cached target", async () => {
  let clock = 0;
  const calls: string[] = [];
  const result = await watchRestart({
    from: "4.18.0",
    to: "4.19.1",
    requested: "4.19.0",
    alive: () => false,
    booted: () => false,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    install: (v) => {
      calls.push(v);
      return Promise.resolve(true);
    },
    heartbeat: () => {},
    command: (pid) => {
      assert.equal(pid, 42);
      return Promise.resolve(
        "/usr/bin/node /usr/lib/node_modules/@theyashgupta/dispatch/dist/server/bootstrap/cli.js --no-open",
      );
    },
    replacementPid: () => 42,
    terminate: (pid) => calls.push(String(pid)),
  });
  assert.deepEqual(calls, ["4.18.0", "42"]);
  assert.equal(result.requested, "4.19.0");
});

test("watcher heartbeats continue through a slow exit and restore", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const beats: number[] = [];
  await watchRestart({
    from: "4.18.0",
    to: "4.19.0",
    heartbeat: () => {
      beats.push(Date.now());
    },
    command: () => Promise.resolve(""),
    replacementPid: () => undefined,
    terminate: () => assert.fail("unexpected signal"),
    alive: () => Date.now() < 600_000,
    booted: () => false,
    now: Date.now,
    sleep: (ms) => {
      t.mock.timers.tick(ms);
      return Promise.resolve();
    },
    install: () => {
      for (let i = 0; i < 150; i++) t.mock.timers.tick(2000);
      return Promise.resolve(true);
    },
  });
  assert.ok(beats.some((ms) => ms > 500_000 && ms < 600_000));
  assert.ok(beats.some((ms) => ms > 950_000));
  const count = beats.length;
  t.mock.timers.tick(60_000);
  assert.equal(beats.length, count);
});

test("rollback leaves a reused or unverifiable pid alone", async () => {
  for (const command of [
    "node /tmp/other.js",
    "node /tmp/other.js /usr/lib/node_modules/@theyashgupta/dispatch/dist/server/bootstrap/cli.js",
    "",
  ]) {
    let now = 0;
    const result = await watchRestart({
      from: "4.18.0",
      to: "4.19.0",
      heartbeat: () => {},
      command: () =>
        command ? Promise.resolve(command) : Promise.reject(new Error("gone")),
      replacementPid: () => 42,
      terminate: () => assert.fail("wrong process"),
      alive: () => false,
      booted: () => false,
      now: () => now,
      sleep: (ms) => {
        now += ms;
        return Promise.resolve();
      },
      install: () => Promise.resolve(true),
    });
    assert.ok(!result.ok && result.rolledBackTo === "4.18.0");
  }
});
