import assert from "node:assert/strict";
import test from "node:test";
import { parkParams } from "./sessions.request.dto.js";

void test("park requires a bounded card id", () => {
  assert.ok(parkParams.safeParse({ id: "x".repeat(256) }).success);
  for (const id of ["", undefined, "x".repeat(257)]) {
    assert.equal(
      parkParams.safeParse({ id }).error?.issues[0]?.message,
      "invalid-card-id",
    );
  }
});
