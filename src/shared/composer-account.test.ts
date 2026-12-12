import assert from "node:assert/strict";
import { test } from "node:test";
import { accountResultNote, composerAccountView } from "./composer-account.js";
import type { ClaudeAccountSummary } from "./types.js";

const now = new Date("2026-12-12T10:00:00Z");
const LONG_DASH = String.fromCharCode(8212);
const REMOVED_ACCOUNT_NAME = "Removed account";

const account = (
  id: string,
  displayName: string,
  extra: Partial<ClaudeAccountSummary> = {},
): ClaudeAccountSummary =>
  ({
    id,
    displayName,
    state: "available",
    limitedUntil: null,
    inUse: false,
    email: `${id}@example.com`,
    ...extra,
  }) as ClaudeAccountSummary;

const accounts = [
  account("default", "Default"),
  account("team", "Team"),
  account("side", "si***@example.com", { state: "login-expired" }),
];

const view = (over: Partial<Parameters<typeof composerAccountView>[0]> = {}) =>
  composerAccountView({
    accounts,
    accountId: "team",
    pendingId: undefined,
    now,
    ...over,
  });

test("the control names the session account and lists every account with its reason", () => {
  const out = view();
  assert.equal(out.hidden, false);
  assert.equal(out.selectedId, "team");
  assert.equal(out.selectedName, "Team");
  assert.deepEqual(
    out.options.map((o) => [o.id, o.disabledReason]),
    [
      ["default", null],
      ["team", null],
      ["side", "Signed out"],
    ],
  );
  assert.equal(out.pendingLine, null);
});

test("the Default account reads by its display name", () => {
  assert.equal(view({ accountId: "default" }).selectedName, "Default");
});

test("the plain Default id finds the default account listed under its own id", () => {
  const managed = [
    account("acct-1", "Default", { isDefault: true }),
    account("team", "Team"),
  ];
  const out = view({ accounts: managed, accountId: "default" });
  assert.equal(out.selectedId, "acct-1");
  assert.equal(out.selectedName, "Default");
  assert.equal(
    view({ accounts: managed, accountId: "acct-1", pendingId: "default" })
      .pendingLine,
    "Restarts after this turn.",
  );
});

test("the control is hidden with one account or none", () => {
  assert.equal(
    view({ accounts: accounts.slice(0, 1), accountId: "default" }).hidden,
    true,
  );
  assert.equal(view({ accounts: [] }).hidden, true);
});

test("the control is hidden before the list loads or with no session account", () => {
  assert.equal(view({ accounts: undefined }).hidden, true);
  assert.equal(view({ accountId: undefined }).hidden, true);
});

test("a removed session account reads as removed and keeps the control for the one account left", () => {
  const out = view({ accounts: accounts.slice(0, 1), accountId: "gone" });
  assert.equal(out.selectedName, REMOVED_ACCOUNT_NAME);
  assert.equal(out.hidden, false);
  assert.deepEqual(
    out.options.map((o) => o.id),
    ["default"],
  );
});

test("a queued change names its target, a removed one, or a restart on the same account", () => {
  assert.equal(
    view({ pendingId: "default" }).pendingLine,
    "Moves to Default after this turn.",
  );
  assert.equal(
    view({ pendingId: "gone" }).pendingLine,
    `Moves to ${REMOVED_ACCOUNT_NAME} after this turn.`,
  );
  assert.equal(
    view({ pendingId: "team" }).pendingLine,
    "Restarts after this turn.",
  );
});

test("a recorded change says the next start or Resume uses it", () => {
  assert.deepEqual(
    accountResultNote({ ok: true, outcome: "recorded" }, "Team", false),
    { text: "Saved. The next start or Resume uses Team.", error: false },
  );
});

test("a move on a chat stream names the next message, a terminal move says moved", () => {
  const moved = { ok: true, outcome: "moved" } as const;
  assert.equal(
    accountResultNote(moved, "Team", true)?.text,
    "The next message runs on Team.",
  );
  assert.equal(accountResultNote(moved, "Team", false)?.text, "Moved to Team.");
});

test("a queued or same answer gives no note, the card's pending line covers a queue", () => {
  for (const outcome of ["queued", "same"] as const) {
    assert.equal(accountResultNote({ ok: true, outcome }, "Team", true), null);
  }
});

test("each refusal gives one error sentence and never the code", () => {
  for (const error of [
    "not-found",
    "no-session",
    "legacy",
    "limit-unknown",
    "unconfirmed",
    "failed",
    "conflict",
    "toString",
  ]) {
    const note = accountResultNote(
      { ok: false, error, message: "raw" },
      "Team",
      false,
    );
    assert.equal(note?.error, true, error);
    assert.ok(note !== null && !note.text.includes(error), error);
    assert.ok(!note.text.includes(LONG_DASH), error);
    assert.match(note.text, /\.$/, error);
  }
});

test("a removed target names the account and asks for another", () => {
  assert.equal(
    accountResultNote(
      { ok: false, error: "not-found", message: "raw" },
      "Team",
      false,
    )?.text,
    "Team is no longer in Dispatch. Pick another account.",
  );
});

test("no view or note carries an email", () => {
  const out = JSON.stringify([
    view({ pendingId: "default" }),
    accountResultNote({ ok: true, outcome: "recorded" }, "Team", false),
  ]);
  assert.doesNotMatch(out, /(team|default|side)@example\.com/);
});
