import assert from "node:assert/strict";
import test from "node:test";
import { sessionTransition } from "./session-transition.js";

void test("only compatible sessions can reuse or resume a thread", () => {
  const target = { provider: "codex", cwd: ".", model: "m", available: true };
  const current = { ...target, live: true };
  assert.equal(sessionTransition(null, target), "create_with_handoff");
  assert.equal(
    sessionTransition(current, { ...target, available: false }),
    "reject",
  );
  assert.equal(
    sessionTransition(current, { ...target, provider: "claude" }),
    "create_with_handoff",
  );
  assert.equal(sessionTransition(current, target), "reuse");
  assert.equal(
    sessionTransition({ ...current, model: null }, target),
    "switch_model_in_session",
  );
  assert.equal(
    sessionTransition({ ...current, live: false }, target),
    "restart_and_resume",
  );
  assert.equal(
    sessionTransition(current, { ...target, cwd: "other" }),
    "restart_and_resume",
  );
});
