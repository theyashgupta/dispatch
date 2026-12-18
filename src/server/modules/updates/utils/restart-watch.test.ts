import test from "node:test";
import assert from "node:assert/strict";
import { watchRestart } from "./restart-watch.js";

test("wait for exit and confirmed boot or restore only a valid version", async () => {
  for (const from of ["4.17.0", "bad@tag", "4.16.0"]) {
    let elapsed = 0;
    const installs: string[] = [];
    const ok = from === "4.17.0";
    const outcome = await watchRestart({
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
    replacementPid: () => 42,
    terminate: (pid) => calls.push(String(pid)),
  });
  assert.deepEqual(calls, ["4.18.0", "42"]);
  assert.equal(result.requested, "4.19.0");
});
