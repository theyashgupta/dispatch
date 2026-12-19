import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAccountReply,
  parseModelPage,
  splitLines,
  versionFromUserAgent,
} from "./app-server-reply.js";

test("splitLines returns the whole lines and keeps the partial tail", () => {
  assert.deepEqual(splitLines('{"a":1}\n{"b":2}\n{"c"'), {
    lines: ['{"a":1}', '{"b":2}'],
    rest: '{"c"',
  });
});

test("splitLines drops blank lines", () => {
  assert.deepEqual(splitLines("\n\n{}\n"), { lines: ["{}"], rest: "" });
});

test("versionFromUserAgent reads the version after the client name", () => {
  assert.equal(
    versionFromUserAgent("dispatch/0.178.0 (Mac OS 27.2.1; arm64) tmux"),
    "0.178.0",
  );
});

test("versionFromUserAgent returns null for an agent with no version", () => {
  assert.equal(versionFromUserAgent("dispatch (Mac OS)"), null);
  assert.equal(versionFromUserAgent(42), null);
});

test("parseAccountReply masks the email and drops the ids", () => {
  const parsed = parseAccountReply({
    account: {
      type: "chatgpt",
      email: "stubuser@example.com",
      planType: "prolite",
      workspaceName: "Team A",
    },
    userId: "user-1",
    requiresOpenaiAuth: true,
    workspaceRouting: { chatgptAccountId: "acct-1" },
  });
  assert.deepEqual(parsed, {
    signedIn: true,
    account: {
      type: "chatgpt",
      maskedEmail: "st***@example.com",
      plan: "prolite",
      workspace: "Team A",
    },
  });
  assert.equal(JSON.stringify(parsed).includes("acct-1"), false);
  assert.equal(JSON.stringify(parsed).includes("user-1"), false);
});

test("parseAccountReply reads an API key account with no email", () => {
  assert.deepEqual(
    parseAccountReply({
      account: { type: "apiKey" },
      requiresOpenaiAuth: true,
    }),
    {
      signedIn: true,
      account: {
        type: "apiKey",
        maskedEmail: null,
        plan: null,
        workspace: null,
      },
    },
  );
});

test("parseAccountReply is signed out when auth is required and no account is set", () => {
  assert.deepEqual(
    parseAccountReply({ account: null, requiresOpenaiAuth: true }),
    { signedIn: false, account: null },
  );
});

test("parseAccountReply is signed in with no account when auth is not required", () => {
  assert.deepEqual(
    parseAccountReply({ account: null, requiresOpenaiAuth: false }),
    { signedIn: true, account: null },
  );
});

test("parseAccountReply returns null for a reply of the wrong shape", () => {
  assert.equal(parseAccountReply({ account: "x" }), null);
  assert.equal(parseAccountReply(null), null);
});

test("parseModelPage maps the models, drops hidden ones and keeps the cursor", () => {
  assert.deepEqual(
    parseModelPage({
      data: [
        {
          id: "gpt-a",
          model: "gpt-a",
          displayName: "GPT-A",
          hidden: false,
          isDefault: true,
          defaultReasoningEffort: "medium",
          supportedReasoningEfforts: [
            { reasoningEffort: "low", description: "" },
            { reasoningEffort: "medium", description: "" },
          ],
          description: "",
        },
        {
          id: "gpt-h",
          model: "gpt-h",
          displayName: "GPT-H",
          hidden: true,
          isDefault: false,
          defaultReasoningEffort: "low",
          supportedReasoningEfforts: [],
        },
      ],
      nextCursor: "p2",
    }),
    {
      models: [
        {
          id: "gpt-a",
          label: "GPT-A",
          efforts: ["low", "medium"],
          defaultEffort: "medium",
          isDefault: true,
        },
      ],
      nextCursor: "p2",
    },
  );
});

test("parseModelPage returns null for a reply of the wrong shape", () => {
  assert.equal(parseModelPage({ data: "x" }), null);
});
