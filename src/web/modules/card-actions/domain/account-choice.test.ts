import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChainAccountState,
  ClaudeAccountSummary,
} from "../../../../shared/types.js";
import {
  accountOptions,
  accountRefusalCopy,
  droppedPickNote,
  FOLDER_MISSING_REASON,
  preselectAccount,
  SIGNED_OUT_REASON,
  startAccountChoice,
  THRESHOLD_MOVE_NOTE,
} from "./account-choice.js";

const now = new Date("2026-12-12T10:00:00Z");
const CLOCK = { hour: "numeric", minute: "2-digit" } as const;
const LONG_DASH = String.fromCharCode(8212);

function account(
  id: string,
  state: ChainAccountState,
  extra: Partial<ClaudeAccountSummary> & { folderMissing?: true } = {},
): ClaudeAccountSummary {
  return {
    id,
    displayName: id.toUpperCase(),
    state,
    limitedUntil: null,
    inUse: false,
    ...extra,
  } as ClaudeAccountSummary;
}

test("each account gives one option in the given order, named by its display name", () => {
  const ordered = accountOptions(
    [account("b", "available"), account("a", "near-limit")],
    now,
  );
  assert.deepEqual(ordered, [
    { id: "b", name: "B", disabledReason: null },
    { id: "a", name: "A", disabledReason: null },
  ]);
});

test("a signed-out account reads as signed out", () => {
  for (const state of ["needs-login", "login-expired"] as const) {
    const [option] = accountOptions([account("a", state)], now);
    assert.equal(option?.disabledReason, SIGNED_OUT_REASON);
  }
});

test("an account with no folder asks to sign in again", () => {
  const [option] = accountOptions(
    [account("a", "available", { folderMissing: true })],
    now,
  );
  assert.equal(option?.disabledReason, FOLDER_MISSING_REASON);
});

test("signed out wins over a missing folder", () => {
  const [option] = accountOptions(
    [account("a", "needs-login", { folderMissing: true })],
    now,
  );
  assert.equal(option?.disabledReason, SIGNED_OUT_REASON);
});

test("only a threshold limit says the start moves to another account", () => {
  const until = new Date(now.getTime() + 60_000).toISOString();
  const [threshold, provider] = accountOptions(
    [
      account("a", "limited", {
        limitedUntil: until,
        limitSource: "threshold",
      }),
      account("b", "limited", { limitedUntil: until }),
    ],
    now,
  );
  assert.equal(threshold?.preselectNote, THRESHOLD_MOVE_NOTE);
  assert.equal(provider !== undefined && "preselectNote" in provider, false);
});

test("a limit later the same day names its end time", () => {
  const until = new Date(now.getTime() + 60_000);
  const [option] = accountOptions(
    [account("a", "limited", { limitedUntil: until.toISOString() })],
    now,
  );
  const clock =
    until.toDateString() === now.toDateString()
      ? until.toLocaleTimeString(undefined, CLOCK)
      : until.toLocaleString(undefined, { weekday: "short", ...CLOCK });
  assert.equal(option?.disabledReason, `At its limit until ${clock}`);
});

test("a limit on a later day names the weekday", () => {
  const until = new Date(now.getTime() + 3 * 24 * 60 * 60_000);
  const [option] = accountOptions(
    [account("a", "limited", { limitedUntil: until.toISOString() })],
    now,
  );
  const clock = until.toLocaleString(undefined, {
    weekday: "short",
    ...CLOCK,
  });
  assert.equal(option?.disabledReason, `At its limit until ${clock}`);
});

test("a limit that has passed, has no time or has a bad time is usable", () => {
  const past = new Date(now.getTime() - 60_000).toISOString();
  for (const limitedUntil of [past, null, "not a date"]) {
    const [option] = accountOptions(
      [account("a", "limited", { limitedUntil })],
      now,
    );
    assert.equal(option?.disabledReason, null);
  }
});

test("available, near-limit, unknown and shadowed-by-home accounts are usable", () => {
  const states = [
    "available",
    "near-limit",
    "unknown",
    "shadowed-by-home",
  ] as const;
  const usable = accountOptions(
    states.map((s) => account(s, s)),
    now,
  );
  assert.ok(usable.every((o) => o.disabledReason === null));
});

test("an option carries no field other than id, name and reason", () => {
  const [option] = accountOptions(
    [account("a", "available", { orgName: "me@example.com" })],
    now,
  );
  assert.deepEqual(Object.keys(option ?? {}).sort(), [
    "disabledReason",
    "id",
    "name",
  ]);
});

const options = [
  { id: "card", name: "Card", disabledReason: null },
  { id: "board", name: "Board", disabledReason: null },
  { id: "active", name: "Active", disabledReason: null },
];

test("the card's own account is preselected first", () => {
  assert.deepEqual(
    preselectAccount({
      options,
      cardAccount: "card",
      boardDefault: "board",
      activeId: "active",
    }),
    { accountId: "card", source: "This card" },
  );
});

test("the board default is preselected when the card has no account", () => {
  assert.deepEqual(
    preselectAccount({
      options,
      cardAccount: undefined,
      boardDefault: "board",
      activeId: "active",
    }),
    { accountId: "board", source: "Board default" },
  );
});

test("the active account is preselected when nothing else is set", () => {
  assert.deepEqual(
    preselectAccount({
      options,
      cardAccount: undefined,
      boardDefault: null,
      activeId: "active",
    }),
    { accountId: "active", source: "Active account" },
  );
});

test("a signed-out, folder-missing or unknown account is skipped", () => {
  const blocked = [
    { id: "card", name: "Card", disabledReason: SIGNED_OUT_REASON },
    { id: "board", name: "Board", disabledReason: FOLDER_MISSING_REASON },
    { id: "active", name: "Active", disabledReason: null },
  ];
  assert.deepEqual(
    preselectAccount({
      options: blocked,
      cardAccount: "card",
      boardDefault: "board",
      activeId: "active",
    }),
    { accountId: "active", source: "Active account" },
  );
  assert.equal(
    preselectAccount({
      options,
      cardAccount: "gone",
      boardDefault: null,
      activeId: "active",
    }).accountId,
    "active",
  );
});

test("a limited account stays preselected", () => {
  const limited = [
    { id: "card", name: "Card", disabledReason: "At its limit until 3:00 PM" },
    { id: "active", name: "Active", disabledReason: null },
  ];
  assert.deepEqual(
    preselectAccount({
      options: limited,
      cardAccount: "card",
      boardDefault: null,
      activeId: "active",
    }),
    { accountId: "card", source: "This card" },
  );
});

const choiceInput = {
  options,
  picked: null,
  cardAccount: undefined,
  boardDefault: "board",
  activeId: "active",
};

test("an untouched control shows the preselect with its source and sends no account", () => {
  assert.deepEqual(startAccountChoice(choiceInput), {
    picked: null,
    selectedId: "board",
    sourceText: "Board default",
    accountId: undefined,
  });
});

test("a pick shows without a source and is the only way an account is sent", () => {
  assert.deepEqual(startAccountChoice({ ...choiceInput, picked: "active" }), {
    picked: "active",
    selectedId: "active",
    sourceText: null,
    accountId: "active",
  });
});

test("a pick that turns disabled or disappears drops back to the preselect", () => {
  const limited = options.map((o) =>
    o.id === "card"
      ? { ...o, disabledReason: "At its limit until 3:00 PM" }
      : o,
  );
  for (const input of [
    { ...choiceInput, options: limited, picked: "card" },
    { ...choiceInput, picked: "gone" },
  ]) {
    assert.deepEqual(startAccountChoice(input), {
      picked: null,
      selectedId: "board",
      sourceText: "Board default",
      accountId: undefined,
    });
  }
});

test("a pick while the control is hidden sends no account", () => {
  const one = options.filter((o) => o.id === "board");
  for (const input of [
    { ...choiceInput, options: one, picked: "board" },
    { ...choiceInput, options: [], picked: "board" },
  ]) {
    const choice = startAccountChoice(input);
    assert.equal(choice.picked, null);
    assert.equal(choice.accountId, undefined);
  }
});

test("each account refusal names the account and uses no long dash", () => {
  for (const code of [
    "account-unknown",
    "account-folder-missing",
    "account-signed-out",
    "session-running",
  ]) {
    const copy = accountRefusalCopy(code, "Team") ?? "";
    assert.ok(copy.includes("Team"), code);
    assert.ok(!copy.includes(LONG_DASH), code);
  }
});

test("a signed-out refusal points to Settings, Accounts", () => {
  assert.equal(
    accountRefusalCopy("account-signed-out", "Team"),
    "Can't start on Team: it is signed out. Sign in again in Settings, Accounts, or pick another account.",
  );
});

test("a dropped pick names the account it dropped", () => {
  assert.equal(
    droppedPickNote("Team"),
    "Team can no longer run. Keep the account above or pick another.",
  );
});

test("another code has no account copy", () => {
  assert.equal(accountRefusalCopy("memory-pressure", "Team"), null);
  assert.equal(accountRefusalCopy("toString", "Team"), null);
});
