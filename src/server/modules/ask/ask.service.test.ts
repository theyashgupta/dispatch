import assert from "node:assert/strict";
import { test, after } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";
import { writeStubClaude } from "../../test-support/stub-claude.js";
const env = isolateEnv();
after(env.cleanup);
writeStubClaude(env.binDir);
const { askClaude, askBusy } = await import("./ask.service.js");

test("an Ask run blocks restart from submission through completion", async () => {
  process.env.ASK_STUB_MODE = "answer";
  const answer = askClaude("question", new AbortController().signal);
  try {
    assert.equal(askBusy(), true);
  } finally {
    assert.match(await answer, /Stub answer/);
  }
  assert.equal(askBusy(), false);
});
