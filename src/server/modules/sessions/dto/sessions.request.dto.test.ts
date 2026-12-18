import assert from "node:assert/strict";
import test from "node:test";
import { sessionParams } from "./sessions.request.dto.js";

void test("park and resume require a bounded card id", () => {
  assert.ok(sessionParams.safeParse({ id: "x".repeat(256) }).success);
  for (const id of ["", undefined, "x".repeat(257)]) {
    assert.equal(
      sessionParams.safeParse({ id }).error?.issues[0]?.message,
      "invalid-card-id",
    );
  }
});
