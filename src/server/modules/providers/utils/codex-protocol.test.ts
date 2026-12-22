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
const fields = Object.fromEntries(
  "email userId accountId chatgptAccountId previousAccountId selectedWorkspaceAccountId workspaceName workspaceRouting accountName rateLimitUpsell installationId sessionToken authToken accessToken apiKey"
    .split(" ")
    .map((key) => [key, { value: "secret" }]),
);
const data = {
  itemId: "a".repeat(56),
  sha: "0123456789".repeat(4),
  displayName: "Name",
  arguments: { email: "a@example.org", token: "sk-test-secret" },
};
test("turn items and tool arguments pass through unchanged", () => {
  for (const header of [
    { method: "turn/completed" },
    { method: "item/tool/call", id: 0 },
    { method: "account/request", id: "request" },
  ]) {
    const message = { ...header, params: { items: [data] } };
    assert.deepEqual(readMessage(JSON.stringify(message)), message);
  }
});
test("account and remote control notifications mask keys and text", () => {
  for (const method of ["account/updated", "remoteControl/status/changed"]) {
    const result = readMessage(
      JSON.stringify({
        method,
        params: {
          rows: [fields],
          text: "a@example.org Bearer abc123",
          sha: data.sha,
        },
      }),
    );
    assert.doesNotMatch(JSON.stringify(result), /secret|example|abc123/);
    assert.equal(result.params?.sha, data.sha);
  }
});
test("thread history preserves tool arguments even with an account call pending", () => {
  const pending = new Map([
    [1, { method: "account/read" }],
    [2, { method: "thread/resume" }],
  ]);
  const result = {
    thread: {
      turns: [
        {
          items: [
            { arguments: { email: "user@example.org", apiKey: "sk-tool" } },
          ],
        },
      ],
    },
  };
  for (const id of [2, 3]) {
    const message = { id, result };
    assert.deepEqual(readMessage(JSON.stringify(message), pending), message);
  }
});
test("only account replies mask account keys", () => {
  const result = {
    rows: [fields],
    displayName: "Name",
    token: "value",
    text: "a@example.org",
    sha: data.sha,
  };
  const pending = new Map([
    [1, { method: "account/read" }],
    [2, { method: "thread/resume" }],
  ]);
  const message = readMessage(JSON.stringify({ id: 1, result }), pending);
  assert.deepEqual(message.result, {
    ...result,
    rows: [
      Object.fromEntries(Object.keys(fields).map((key) => [key, "[masked]"])),
    ],
  });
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
test("RPC errors mask text and preserve long identifiers", () => {
  const result = readMessage(
    JSON.stringify({
      id: 1,
      error: {
        code: -1,
        message: "token: test-secret a@example.org " + data.sha,
      },
    }),
  );
  assert.doesNotMatch(JSON.stringify(result), /secret|example/);
  assert.ok(result.error?.message.includes(data.sha));
});
