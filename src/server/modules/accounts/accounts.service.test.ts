import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isolateEnv } from "../../test-support/fixtures.js";

isolateEnv();
const accounts =
  await import("../../services/orchestration/claude-accounts.js");
const chainState =
  await import("../../services/orchestration/account-chain-state.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const { chosenAccountRefusal, isKnownAccount, startAccountFor } =
  await import("./accounts.service.js");
setOrchestrationConfig({ linearApiKey: "", port: 4700 });

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_GONE = "33333333-3333-4333-8333-333333333333";

for (const [id, email] of [
  [ID_A, "a@example.com"],
  [ID_B, "b@example.com"],
] as const) {
  await accounts.upsertAccount({
    id,
    email,
    orgId: `org-${id}`,
    orgName: "Org",
    subscriptionType: "pro",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  await accounts.materializeConfigDir(id);
}

const entry = (
  state: "limited" | "needs-login" | "login-expired" | "available",
) => ({ state, buckets: [], limitedUntil: null });

void test("the default account and a registry account are known, a removed one is not", async () => {
  assert.equal(await isKnownAccount("default"), true);
  assert.equal(await isKnownAccount(ID_A), true);
  assert.equal(await isKnownAccount(ID_GONE), false);
});

void test("a chosen account that is ready or at its limit is not refused", async () => {
  await chainState.writeChainState({
    ...chainState.emptyChainState(),
    accounts: { [ID_A]: entry("limited") },
  });
  assert.equal(await chosenAccountRefusal(ID_A), null);
  assert.equal(await chosenAccountRefusal("default"), null);
});

void test("a chosen account that is removed is refused", async () => {
  assert.equal(await chosenAccountRefusal(ID_GONE), "account-unknown");
});

void test("a chosen account that is signed out or expired is refused", async () => {
  await chainState.writeChainState({
    ...chainState.emptyChainState(),
    accounts: { [ID_A]: entry("needs-login"), [ID_B]: entry("login-expired") },
  });
  assert.equal(await chosenAccountRefusal(ID_A), "account-signed-out");
  assert.equal(await chosenAccountRefusal(ID_B), "account-signed-out");
  await chainState.writeChainState(chainState.emptyChainState());
});

void test("a chosen account whose folder is gone from disk is refused", async () => {
  fs.rmSync(accounts.accountDir(ID_B), { recursive: true, force: true });
  assert.equal(await chosenAccountRefusal(ID_B), "account-folder-missing");
  await accounts.materializeConfigDir(ID_B);
  assert.equal(await chosenAccountRefusal(ID_B), null);
});

void test("the board default applies when the card has no session account", async () => {
  assert.deepEqual(
    await startAccountFor({ sessionAccount: undefined, boardDefault: ID_A }),
    { accountId: ID_A, source: "board" },
  );
});

void test("a board default that was removed falls to the global account with a warning", async () => {
  await accounts.setActiveAccount(ID_B);
  const got = await startAccountFor({
    sessionAccount: undefined,
    boardDefault: ID_GONE,
  });
  assert.equal(got.accountId, ID_B);
  assert.ok(got.warning);
  await accounts.setActiveAccount("default");
});

void test("a session account that is signed out is skipped for the board default", async () => {
  await chainState.writeChainState({
    ...chainState.emptyChainState(),
    accounts: { [ID_A]: entry("needs-login") },
  });
  const got = await startAccountFor({
    sessionAccount: ID_A,
    boardDefault: ID_B,
  });
  assert.equal(got.accountId, ID_B);
  assert.match(got.warning ?? "", /account of this session/);
  await chainState.writeChainState(chainState.emptyChainState());
});
