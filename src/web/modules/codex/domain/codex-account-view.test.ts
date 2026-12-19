import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CodexAccount,
  CodexStatus,
} from "../../../../shared/codex-status.js";
import { codexAccountView } from "./codex-account-view.js";

function status(over: Partial<CodexStatus>): CodexStatus {
  return {
    state: "ready",
    version: "1.2.3",
    account: null,
    models: [],
    checkedAt: "2026-12-17T00:00:00.000Z",
    ...over,
  };
}

function account(over: Partial<CodexAccount>): CodexAccount {
  return {
    type: "chatgpt",
    maskedEmail: "y***@example.com",
    plan: "plus",
    workspace: null,
    ...over,
  };
}

const note =
  "Signed in with the Codex CLI. Dispatch does not keep your Codex credential.";

test("ready shows identity, version note and model count", () => {
  const models = [1, 2, 3].map((n) => ({
    id: String(n),
    label: String(n),
    efforts: [],
    defaultEffort: "low",
    isDefault: n === 1,
  }));
  assert.deepEqual(
    codexAccountView(
      status({ account: account({ workspace: "Acme" }), models }),
    ),
    {
      badge: "Ready",
      tone: "ok",
      lines: ["y***@example.com · Plus · Acme", `Codex CLI 1.2.3. ${note}`],
      hint: null,
      modelCount: "3 models available",
    },
  );
});

test("ready with one model uses the singular", () => {
  const model = {
    id: "a",
    label: "A",
    efforts: [],
    defaultEffort: "low",
    isDefault: true,
  };
  assert.equal(
    codexAccountView(status({ models: [model] })).modelCount,
    "1 model available",
  );
});

test("ready with a null version and a null account has only the note", () => {
  assert.deepEqual(codexAccountView(status({ version: null })).lines, [note]);
});

test("each plan maps to its label", () => {
  const plans: [string, string][] = [
    ["free", "Free"],
    ["go", "Go"],
    ["plus", "Plus"],
    ["pro", "Pro"],
    ["prolite", "Pro Lite"],
    ["promax", "Pro Max"],
    ["team", "Team"],
    ["business", "Business"],
    ["enterprise", "Enterprise"],
    ["edu", "Edu"],
  ];
  for (const [plan, label] of plans) {
    const line = codexAccountView(
      status({ account: account({ maskedEmail: "a@b.c", plan }) }),
    ).lines[0];
    assert.equal(line, `a@b.c · ${label}`);
  }
});

test("an unknown plan shows as given and a null plan is left out", () => {
  assert.equal(
    codexAccountView(status({ account: account({ plan: "zeta" }) })).lines[0],
    "y***@example.com · zeta",
  );
  assert.equal(
    codexAccountView(status({ account: account({ plan: null }) })).lines[0],
    "y***@example.com",
  );
});

test("account types without an email get a name", () => {
  const first = (type: string) =>
    codexAccountView(
      status({ account: account({ type, maskedEmail: null, plan: null }) }),
    ).lines[0];
  assert.equal(first("apiKey"), "API key");
  assert.equal(first("amazonBedrock"), "Amazon Bedrock");
  assert.equal(first("other"), "other");
});

test("the three failure states carry a hint and no model count", () => {
  assert.deepEqual(codexAccountView(status({ state: "not-signed-in" })), {
    badge: "Not signed in",
    tone: "warn",
    lines: [],
    hint: "Run codex login in a terminal, then select Recheck.",
    modelCount: null,
  });
  assert.deepEqual(codexAccountView(status({ state: "not-installed" })), {
    badge: "Not installed",
    tone: "warn",
    lines: [],
    hint: "Codex CLI was not found on PATH. Install it, then select Recheck.",
    modelCount: null,
  });
  assert.deepEqual(codexAccountView(status({ state: "error" })), {
    badge: "Error",
    tone: "error",
    lines: [],
    hint: "Codex CLI did not answer. Run codex doctor in a terminal, then select Recheck.",
    modelCount: null,
  });
});
