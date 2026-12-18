import assert from "node:assert/strict";
import test from "node:test";
import { isolateEnv } from "./fixtures.js";
import { AUTO_BUSY_PANE, installFakeTmux, WARMING_ROW } from "./fake-tmux.js";

void test("the auto footer shows the control before the agent count", () => {
  assert.match(
    AUTO_BUSY_PANE,
    /auto mode on \(shift\+tab to cycle\) · esc to interrupt · ← 1 agent/,
  );
});

void test("the warming status keeps the advisor text without an interrupt control", () => {
  assert.match(
    WARMING_ROW,
    /│ {2}░{10} {2}warming up +Advisor Tool .* · \/advisor$/,
  );
  assert.doesNotMatch(WARMING_ROW, /esc to interrupt/);
});

void test("the fake distinguishes a cleared config folder from an unreadable session", async (t) => {
  const env = isolateEnv();
  t.after(env.cleanup);
  const fake = installFakeTmux(env);
  const { setSessionEnv, sessionEnvMatches } =
    await import("../shared/tmux/index.js");
  const key = "CLAUDE_CONFIG_DIR";
  await setSessionEnv("=one", key, env.home);
  assert.equal(await sessionEnvMatches("=one", key, env.home), true);
  assert.equal(await sessionEnvMatches("=one", key, undefined), false);
  assert.equal(await sessionEnvMatches("=two", key, undefined), true);
  await setSessionEnv("=one", key, undefined);
  assert.equal(await sessionEnvMatches("=one", key, undefined), true);
  fake.reset({ "env-error": "" });
  assert.equal(await sessionEnvMatches("=one", key, undefined), false);
});
