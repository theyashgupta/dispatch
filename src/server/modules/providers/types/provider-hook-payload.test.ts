import assert from "node:assert/strict";
import test from "node:test";
import type { ProviderHookPayload } from "./provider-hook-payload.js";
import { ingestClaudeHook } from "../utils/index.js";

void test("the hook payload distinguishes missing work lists from empty lists", () => {
  const payload: ProviderHookPayload = ingestClaudeHook({
    background_tasks: [],
    session_crons: "invalid",
  });
  assert.deepEqual(payload.background_tasks, []);
  assert.equal(payload.session_crons, undefined);
});
