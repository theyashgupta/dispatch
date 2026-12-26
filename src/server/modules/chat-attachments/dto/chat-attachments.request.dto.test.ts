import test from "node:test";
import assert from "node:assert/strict";
import { attachmentParams } from "./chat-attachments.request.dto.js";
test("only opaque ids can select an upload", () => {
  const params = { sessionId: "chat:one", attachmentId: crypto.randomUUID() };
  assert.ok(attachmentParams.safeParse(params).success);
  for (const value of ["..", "../file", "a/b", "", "a".repeat(257)])
    for (const key of Object.keys(params))
      assert.equal(
        attachmentParams.safeParse({ ...params, [key]: value }).success,
        false,
      );
});
