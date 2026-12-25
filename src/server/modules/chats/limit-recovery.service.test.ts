import test from "node:test";
import assert from "node:assert/strict";
import { recoveryTimers } from "./limit-recovery.service.js";

test("early wakes rearm and a cancelled callback cannot fire its replacement", async () => {
  let now = 0;
  const tasks: (() => Promise<void>)[] = [];
  const sent: string[] = [];
  const timers = recoveryTimers({
    now: () => now,
    setTimer: (task, delay) => {
      assert.ok(delay <= 2147483647);
      tasks.push(task);
      return () => {};
    },
    resume: (id) => {
      sent.push(id);
      return Promise.resolve();
    },
  });
  const armed = {
    resetAt: new Date(3000000000).toISOString(),
    autoResume: true,
  };
  timers.schedule("chat", armed);
  await tasks[0]();
  assert.equal(tasks.length, 2);
  timers.schedule("chat", armed);
  now = 3000000000;
  await tasks[1]();
  assert.deepEqual(sent, []);
  await tasks[2]();
  await tasks[2]();
  assert.deepEqual(sent, ["chat"]);
});
