import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const {
  CLAUDE_ACCOUNTS_DIR,
  CLAUDE_ACCOUNTS_REGISTRY_PATH,
  setOrchestrationConfig,
} = await import("../../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "", port: 4700 });
const registry = await import("./registry.service.js");
const claude = await import("../../services/orchestration/claude-accounts.js");
const { assertUsableAccount, startAccountFor } =
  await import("./accounts.service.js");

void test("manual refresh preserves the missing account result and shares Claude's per-account gap", async () => {
  const { refreshUsageManually } =
    await import("../../services/orchestration/claude-usage.js");
  const id = "33333333-3333-4333-8333-333333333333";
  assert.deepEqual(await registry.refreshAccountUsage(id), {
    ok: true,
    usage: {
      status: "unavailable",
      windows: [],
      fetchedAt: null,
      error: "no-token",
    },
  });
  assert.deepEqual(await refreshUsageManually(id), {
    ok: false,
    error: "too-soon",
  });
});

for (const id of ["33333333-3333-4333-8333-333333333333", "codex"]) {
  void test(`an unregistered account cannot become active: ${id}`, async () => {
    const before = registry.getActiveAccountId();
    assert.deepEqual(await registry.setActiveAccount(id), {
      ok: false,
      error: "not-found",
    });
    assert.equal(registry.getActiveAccountId(), before);
  });
  void test(`starts skip an unregistered preference and reject an explicit choice: ${id}`, async () => {
    const { movableAccount } =
      await import("../../services/orchestration/session-model.js");
    assert.equal(await movableAccount(id, true), null);
    await assert.rejects(
      claude.resolveLaunchAccount(id),
      id === "codex"
        ? /not a valid account id/
        : { message: claude.REMOVED_ACCOUNT_MESSAGE },
    );
    await assert.rejects(assertUsableAccount(id), { code: "account-unknown" });
    const pick = await startAccountFor({
      sessionAccount: id,
      boardDefault: id,
    });
    assert.equal(pick.accountId, "default");
    assert.ok(pick.warning);
    assert.deepEqual(await registry.setChainOrder(["default", id]), {
      ok: false,
      error: "invalid-order",
    });
  });
}

void test("a legacy registry gains a provider only in memory", async () => {
  const account = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "a@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "pro",
    createdAt: "2025-01-01",
    lastLoginAt: "2025-01-01",
    position: 1,
    label: "Old",
  };
  const file = { version: 2, accounts: [account], defaultPosition: 0 };
  fs.mkdirSync(CLAUDE_ACCOUNTS_DIR, { recursive: true });
  fs.writeFileSync(CLAUDE_ACCOUNTS_REGISTRY_PATH, JSON.stringify(file));
  const entries = await registry.listAccounts();
  assert.deepEqual(
    entries.map(({ provider, account }) => [provider, account.id]),
    [
      ["claude", "default"],
      ["claude", account.id],
    ],
  );
  assert.deepEqual(
    (await registry.listAccountSummaries()).map((a) => a.id),
    entries.map((e) => e.account.id),
  );
  assert.deepEqual(await registry.setAccountLabel(account.id, "New"), {
    ok: true,
  });
  const order = [account.id, "default"];
  assert.deepEqual(await registry.setChainOrder(order), { ok: true, order });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(CLAUDE_ACCOUNTS_REGISTRY_PATH, "utf8")),
    {
      ...file,
      defaultPosition: 1,
      accounts: [{ ...account, label: "New", position: 0 }],
    },
  );
});
