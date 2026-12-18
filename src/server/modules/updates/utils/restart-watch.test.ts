import test from "node:test";
import assert from "node:assert/strict";
import { watchRestart } from "./restart-watch.js";

test("wait for exit and confirmed boot or restore only a valid version", async () => {
  for (const from of ["4.17.0", "bad@tag", "4.16.0"]) {
    let elapsed = 0;
    const installs: string[] = [];
    const ok = from === "4.17.0";
    const outcome = await watchRestart({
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
