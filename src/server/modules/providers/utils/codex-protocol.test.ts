import assert from "node:assert/strict";
import { test } from "node:test";
import {
  policy,
  readMessage,
  rpcFailure,
  versionWarning,
} from "./codex-protocol.js";

test("read policy has no network or write access", () => {
  assert.deepEqual(policy("read", "/repo", "untrusted"), {
    approvalPolicy: "untrusted",
    approvalsReviewer: "user",
    sandboxPolicy: { type: "readOnly", networkAccess: false },
  });
});
test("mask private fields everywhere and preserve commands and item text", () => {
  const text = "echo a@example.org sk-proj-1234567890abc Bearer abc123";
  const fields = Object.fromEntries(
    "email userId accountId workspaceName workspaceRouting displayName accountName rateLimitUpsell installationId sessionToken authToken accessToken token"
      .split(" ")
      .map((k) => [k, { value: "secret" }]),
  );
  for (const header of [
    { method: "item/started" },
    { method: "new", id: 0 },
    { method: "other" },
    { id: 2 },
  ]) {
    const message = readMessage(
      JSON.stringify({
        ...header,
        params: { text, rows: [fields] },
        result: { text },
        error: { message: text },
      }),
    );
    assert.doesNotMatch(JSON.stringify(message), /secret/);
    if (header.method === "item/started" || header.method === "new")
      assert.equal(message.params?.text, text);
    else assert.doesNotMatch(JSON.stringify(message.params), /example|123/);
    assert.doesNotMatch(
      JSON.stringify([message.result, message.error]),
      /example|123/,
    );
  }
});
test("unknown variants are missing methods and error text is safe", () => {
  assert.equal(
    rpcFailure({ code: -32600, message: "unknown variant foo" }).code,
    "method-missing",
  );
  assert.doesNotMatch(
    rpcFailure({ code: -32600, message: "a@example.org sk-test-secret" })
      .message,
    /example|secret/,
  );
});
test("only the tested server version has no warning", () => {
  assert.equal(versionWarning("dispatch/0.178.0 (Mac OS)"), undefined);
  assert.ok(versionWarning("dispatch/0.179.0 (Mac OS)"));
  assert.ok(versionWarning(undefined));
  assert.equal(
    rpcFailure({ code: -32601, message: "No method" }).code,
    "method-missing",
  );
});
test("mask credentials in errors without changing an execution id", () => {
  const itemId = "exec-132a86ad-42cb-4118-9f4d-519ae8c158bc";
  const result = readMessage(
    JSON.stringify({
      method: "turn/completed",
      params: { itemId, error: { message: "token: test-secret" } },
    }),
  );
  assert.equal(result.params?.itemId, itemId);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});
