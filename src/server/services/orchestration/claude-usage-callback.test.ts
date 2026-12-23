import test from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const usage = await import("./claude-usage.js");

const ADDED = "11111111-1111-4111-8111-111111111111";

void test("the listener runs after a Default refresh and not after an added account refresh", async (t) => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({})));
  let calls = 0;
  usage.onDefaultUsageRefreshed(() => {
    calls += 1;
  });
  await usage.refreshUsage(ADDED);
  assert.equal(calls, 0);
  await usage.refreshUsage("default");
  assert.equal(calls, 1);
  await usage.runUsageTick(Date.now() + 2 * 60 * 60 * 1000);
  assert.equal(calls, 2);
});
