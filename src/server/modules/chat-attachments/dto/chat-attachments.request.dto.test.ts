import test from "node:test";
import assert from "node:assert/strict";
import {
  attachmentParams,
  uploadQuery,
} from "./chat-attachments.request.dto.js";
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

test("S3 uploads clean the basename and require a usable name", () => {
  for (const name of ["", " ", ".", "..", "a".repeat(256)])
    assert.equal(uploadQuery.safeParse({ name }).success, false);
  assert.equal(uploadQuery.parse({ name: "../a..b\t" }).name, "a.b");
});
