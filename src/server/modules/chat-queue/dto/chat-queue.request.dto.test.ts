import assert from "node:assert/strict";
import test from "node:test";
import { holdBody } from "./chat-queue.request.dto.js";

void test("a forced interrupt requires a bounded session and run", () => {
  const force = { force: true, sessionId: "session", runId: "turn" };
  assert.deepEqual(holdBody.parse(force), force);
  for (const invalid of [
    { sessionId: undefined },
    { runId: undefined },
    { runId: "" },
    { sessionId: "s".repeat(513) },
    { runId: "r".repeat(513) },
    { force: "true" },
  ])
    assert.equal(holdBody.safeParse({ ...force, ...invalid }).success, false);
  assert.deepEqual(holdBody.parse({}), {});
});
