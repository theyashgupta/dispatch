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

void test("resume and park refusals keep the server explanation", () => {
  for (const reason of [
    "resume-failed",
    "resume-not-ready",
    "resuming",
    "no-conversation",
    "in-progress",
  ] as const) {
    const result = {
      status: 409,
      error: reason === "in-progress" ? "park-refused" : "resume-refused",
      reason,
    };
    assert.equal(parkFailureCopy(result), PARK_REFUSALS[reason]);
    assert.equal(
      parkFailureCopy({ ...result, text: "Server explanation." }),
      "Server explanation.",
    );
  }
  assert.equal(
    parkFailureCopy({ status: 500, error: "resume-failed" }, "resume"),
    PARK_REFUSALS["resume-failed"],
  );
});

void test("a stalled renewal gives a readable refusal", () => {
  assert.equal(
    parkFailureCopy({ status: 409, error: "account-renewal-stuck" }, "resume"),
    "The login renewal does not respond. Try again when it finishes.",
  );
});
