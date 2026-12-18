import test from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_TRANSCRIPT_TESTED_VERSION } from "./transcript-events.js";

test("the tested transcript version is 2.1.352", () => {
  assert.equal(CLAUDE_TRANSCRIPT_TESTED_VERSION, "2.1.352");
});
