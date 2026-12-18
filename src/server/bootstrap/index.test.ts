import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { mountApi } = await import("./index.js");
const { serverVersionHeader } = await import("../modules/updates/index.js");
const { remoteAuthRouter } = await import("../routes/remote-auth-gate.js");
const express = (await import("express")).default;

test("version middleware runs before parsers can reject API requests", (t) => {
  const app = express();
  const use = t.mock.method(app, "use");
  mountApi(app, express.Router());
  assert.equal(use.mock.calls[0]?.arguments[0], serverVersionHeader);
  assert.equal(use.mock.calls[1]?.arguments[0], remoteAuthRouter);
});

test("idle checks include all shutdown owners and update exit uses the normal teardown", async (t) => {
  t.mock.method(process, "exit", () => assert.fail("update bypassed teardown"));
  const { startServiceUpdates } = await import("./index.js");
  const schedule =
    t.mock.fn<NonNullable<Parameters<typeof startServiceUpdates>[2]>>();
  const calls: string[] = [];
  const tools = {
    loop: () => void calls.push("loop"),
    supervisor: () => void calls.push("supervisor"),
    watchdog: () => void calls.push("watchdog"),
    status: () => void calls.push("status"),
    tunnel: () => void calls.push("tunnel"),
    children: () => {
      calls.push("children");
      return Promise.resolve();
    },
    exit: () => void calls.push("exit"),
  };
  let owner = "none";
  startServiceUpdates(
    {
      ask: () => owner === "ask",
      granola: () => owner === "granola",
      owned: () => owner === "owned",
    },
    tools,
    schedule,
  );
  const activity = schedule.mock.calls[0]?.arguments[0];
  assert.ok(activity);
  for (owner of ["ask", "granola", "owned", "none"]) {
    assert.equal(activity.active(), owner !== "none", owner);
  }
  await activity.exit();
  assert.deepEqual(calls, [
    "loop",
    "supervisor",
    "watchdog",
    "status",
    "tunnel",
    "children",
    "exit",
  ]);
});
