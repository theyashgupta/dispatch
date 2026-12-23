import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../../shared/board-key.js";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import {
  ACTIVE_ACCOUNT_LABEL,
  ACTIVE_ACCOUNT_OPTION,
  defaultAccountFromPick,
  defaultAccountView,
  GONE_DEFAULT_NOTE,
  knownDefaultAccount,
} from "./default-account.js";
import {
  isPolicyDirty,
  policyFormValues,
  policyPayload,
} from "./policy-form.js";

const NOW = new Date("2026-10-01T12:00:00.000Z");
const WORK = "0a0a0a0a-0000-4000-8000-000000000001";
const TEAM = "0b0b0b0b-0000-4000-8000-000000000002";
const OUT = "0c0c0c0c-0000-4000-8000-000000000003";
const BARE = "0d0d0d0d-0000-4000-8000-000000000004";
const GONE = "0e0e0e0e-0000-4000-8000-000000000005";

const account = (
  id: string,
  displayName: string,
  extra: Partial<ClaudeAccountSummary> = {},
): ClaudeAccountSummary => ({
  id,
  displayName,
  isDefault: false,
  orgName: "",
  subscriptionType: "",
  buckets: [],
  usage: { status: "unavailable", windows: [], fetchedAt: null },
  position: 0,
  state: "available",
  limitedUntil: null,
  inUse: false,
  ...extra,
});

const accounts = [
  account("default", "Default", { isDefault: true, inUse: true }),
  account(WORK, "wo***@example.com"),
  account(TEAM, "Team", {
    state: "limited",
    limitedUntil: "2026-10-01T14:00:00.000Z",
    limitSource: "threshold",
  }),
  account(OUT, "ou***@example.com", { state: "login-expired" }),
  account(BARE, "Bare", { folderMissing: true }),
];

const view = (
  stored: string | null,
  value: string | null = stored,
  list: readonly ClaudeAccountSummary[] | undefined = accounts,
) => defaultAccountView({ accounts: list, stored, value, now: NOW });

const saved = policyFormValues(defaultBoardPolicy(DEFAULT_BOARD_KEY));

test("the first option is the active account, then each account by its display name", () => {
  const got = view(null);
  assert.deepEqual(
    got?.options.map((o) => o.name),
    [
      ACTIVE_ACCOUNT_LABEL,
      "Default",
      "wo***@example.com",
      "Team",
      "ou***@example.com",
      "Bare",
    ],
  );
  assert.equal(got?.options[0]?.id, ACTIVE_ACCOUNT_OPTION);
});

test("no default selects Use the active account and shows no hint", () => {
  const got = view(null);
  assert.equal(got?.selectedId, ACTIVE_ACCOUNT_OPTION);
  assert.equal(got?.name, ACTIVE_ACCOUNT_LABEL);
  assert.equal(got?.hint, null);
});

test("a signed-out account and an account with no folder are disabled with the reason", () => {
  const reasons = Object.fromEntries(
    (view(null)?.options ?? []).map((o) => [o.id, o.disabledReason]),
  );
  assert.equal(reasons[OUT], "Logged out");
  assert.equal(reasons[BARE], "No folder, sign in again");
});

test("an account at its limit can be picked and carries no reason or note", () => {
  const team = view(null)?.options.find((o) => o.id === TEAM);
  assert.deepEqual(team, { id: TEAM, name: "Team", disabledReason: null });
});

test("a stored default shows its name, and a signed-out default shows the reason", () => {
  assert.equal(view(WORK)?.name, "wo***@example.com");
  assert.equal(view(WORK)?.hint, null);
  assert.equal(view(OUT)?.hint, "Logged out");
});

test("the field is hidden with one account, none, or while the list loads", () => {
  assert.equal(view(null, null, accounts.slice(0, 1)), null);
  assert.equal(view(null, null, []), null);
  assert.equal(
    defaultAccountView({
      accounts: undefined,
      stored: null,
      value: null,
      now: NOW,
    }),
    null,
  );
});

test("a removed default shows Use the active account and the gone line", () => {
  const values = knownDefaultAccount(
    { ...saved, defaultAccountId: GONE },
    accounts,
  );
  assert.equal(values.defaultAccountId, null);
  const got = view(GONE, values.defaultAccountId);
  assert.equal(got?.selectedId, ACTIVE_ACCOUNT_OPTION);
  assert.equal(got?.hint, GONE_DEFAULT_NOTE);
  assert.equal(view(GONE, WORK)?.hint, null);
});

test("a removed default makes the form dirty, and the save clears it", () => {
  const stored = { ...saved, defaultAccountId: GONE };
  const values = knownDefaultAccount(stored, accounts);
  assert.equal(isPolicyDirty(values, stored), true);
  assert.equal(policyPayload(values, stored).defaultAccountId, null);
});

test("a removed default stays as stored while the field is hidden", () => {
  const stored = { ...saved, defaultAccountId: GONE };
  for (const list of [undefined, [], accounts.slice(0, 1)]) {
    const values = knownDefaultAccount(stored, list);
    assert.equal(values.defaultAccountId, GONE);
    assert.equal(isPolicyDirty(values, stored), false);
    assert.equal("defaultAccountId" in policyPayload(values, stored), false);
  }
});

test("a known default stays as stored", () => {
  const stored = { ...saved, defaultAccountId: WORK };
  assert.equal(knownDefaultAccount(stored, accounts), stored);
});

test("a pick maps to the stored id, and the active option maps to null", () => {
  assert.equal(defaultAccountFromPick(ACTIVE_ACCOUNT_OPTION), null);
  assert.equal(defaultAccountFromPick(WORK), WORK);
  assert.equal(defaultAccountFromPick("default"), "default");
});

test("a stored default resolves to the managed default account once Default moved", () => {
  const moved = [
    account(WORK, "Default", { isDefault: true, managedDefault: true }),
    account(TEAM, "Team"),
  ];
  const stored = { ...saved, defaultAccountId: "default" };
  assert.equal(knownDefaultAccount(stored, moved), stored);
  const got = defaultAccountView({
    accounts: moved,
    stored: "default",
    value: "default",
    now: NOW,
  });
  assert.equal(got?.selectedId, WORK);
  assert.equal(got?.name, "Default");
  assert.equal(got?.hint, null);
  const none = [account(WORK, "Work"), account(TEAM, "Team")];
  assert.equal(knownDefaultAccount(stored, none).defaultAccountId, null);
});

test("the board default picker offers the active choice and Claude accounts only", () => {
  const accounts = [account(WORK, "Work"), account(TEAM, "Team")];
  const view = defaultAccountView({
    accounts,
    stored: null,
    value: null,
    now: NOW,
  });
  assert.deepEqual(
    view?.options.map((o) => o.id),
    [ACTIVE_ACCOUNT_OPTION, WORK, TEAM],
  );
});
