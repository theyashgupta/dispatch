import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DISPATCH_DATA_DIR, DISPATCH_INSTANCE_ID } from "./data-dir.js";

void test("the instance id preserves the original ttyd directory fingerprint", () => {
  const digest = createHash("sha256").update(DISPATCH_DATA_DIR).digest("hex");
  assert.equal(DISPATCH_INSTANCE_ID, digest.slice(0, 12));
});
