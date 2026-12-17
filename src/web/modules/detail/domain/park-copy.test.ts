import assert from "node:assert/strict";
import test from "node:test";
import { PARK_REFUSALS } from "../../../../shared/session-park.js";
import { parkFailureCopy } from "./park-copy.js";

void test("park prefers server text and falls back to shared refusal text", () => {
  const refusal = { status: 409, error: "park-refused", reason: "draft" };
  assert.equal(
    parkFailureCopy({ ...refusal, text: "Clear this draft." }),
    "Clear this draft.",
  );
  assert.equal(parkFailureCopy(refusal), PARK_REFUSALS.draft);
  assert.equal(
    parkFailureCopy({ status: null }),
    "Couldn't reach the server. Try again.",
  );
  assert.equal(parkFailureCopy({ status: 404 }), "This card no longer exists.");
  assert.equal(
    parkFailureCopy({ status: 409, error: "park-refused", reason: "unknown" }),
    "Could not park the session. Try again.",
  );
});
