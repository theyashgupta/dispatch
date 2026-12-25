import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROVIDER_ID } from "../../../shared/active-session.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(() => env.cleanup());
const { assertTypable } = await import("./session-input.service.js");

test("stream input accepts a leading mention", async () => {
  await assertTypable("@path", "", "stream", DEFAULT_PROVIDER_ID);
});
test("tmux input still refuses a leading mention", async () => {
  await assert.rejects(
    assertTypable("@path", "", "tmux", DEFAULT_PROVIDER_ID),
    { code: "invalid-text" },
  );
});

test("a Codex chat reads a leading mention as plain text", async () => {
  await assert.doesNotReject(
    assertTypable("@src/a.ts explain", "/nonexistent", "stream", "codex"),
  );
});
