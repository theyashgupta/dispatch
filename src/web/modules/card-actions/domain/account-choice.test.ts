import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FOLDER_MISSING_REASON,
  SIGNED_OUT_REASON,
} from "../../../../shared/account-options.js";
import {
  accountRefusalCopy,
  droppedPickNote,
  preselectAccount,
  preselectReviewAccount,
  reviewLimitNotice,
  reviewAccountOptions,
  startAccountChoice,
} from "./account-choice.js";

const LONG_DASH = String.fromCharCode(8212);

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

test("a review preselects its stored account, else the active account", () => {
  assert.deepEqual(preselectReviewAccount("board", "active"), {
    accountId: "board",
    source: "This review",
  });
  assert.deepEqual(preselectReviewAccount(undefined, "active"), {
    accountId: "active",
    source: "Active account",
  });
});

test("a review start ignores the board default and keeps a stored account that cannot run", () => {
  const signedOut = options.map((o) =>
    o.id === "card" ? { ...o, disabledReason: SIGNED_OUT_REASON } : o,
  );
  assert.deepEqual(
    startAccountChoice({ ...choiceInput, review: { account: undefined } }),
    {
      picked: null,
      selectedId: "active",
      sourceText: "Active account",
      accountId: undefined,
    },
  );
  assert.deepEqual(
    startAccountChoice({
      ...choiceInput,
      options: signedOut,
      review: { account: "card" },
    }),
    {
      picked: null,
      selectedId: "card",
      sourceText: "This review",
      accountId: undefined,
    },
  );
});

test("a pick on a review start is sent", () => {
  assert.equal(
    startAccountChoice({
      ...choiceInput,
      picked: "board",
      review: { account: "card" },
    }).accountId,
    "board",
  );
});

test("the review options carry no threshold note", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  const limited = reviewAccountOptions(
    [
      {
        id: "a2",
        displayName: "Team",
        orgName: "",
        subscriptionType: "",
        isDefault: false,
        buckets: [],
        usage: { status: "unavailable", windows: [], fetchedAt: null },
        position: 0,
        state: "limited",
        limitSource: "threshold",
        limitedUntil: "2026-01-01T13:00:00Z",
        inUse: false,
      },
    ],
    now,
  );
  assert.equal(limited.length, 1);
  assert.equal(limited[0]?.preselectNote, undefined);
  assert.notEqual(limited[0]?.disabledReason, null);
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

test("a limited review sends the first ready alternative unless the user picks", () => {
  const input = {
    options,
    picked: null,
    cardAccount: undefined,
    boardDefault: null,
    activeId: "active",
    review: { account: "card", limitedAccountId: "card" },
  };
  const choice = startAccountChoice(input);
  assert.equal(choice.selectedId, "board");
  assert.match(reviewLimitNotice(options, "card"), /Another account/);
  assert.equal(choice.accountId, "board");
  assert.equal(
    startAccountChoice({ ...input, picked: "card" }).accountId,
    "card",
  );
  assert.equal(
    startAccountChoice({
      ...input,
      options: [
        options[0],
        { ...options[1], disabledReason: "Busy" },
        options[2],
      ],
    }).accountId,
    "active",
  );
  for (const list of [
    [],
    options.slice(0, 1),
    [options[0], { ...options[1], disabledReason: "Busy" }],
  ]) {
    const kept = startAccountChoice({ ...input, options: list });
    assert.doesNotMatch(reviewLimitNotice(list, "card"), /Another account/);
    assert.equal(kept.selectedId, "card");
    assert.equal(kept.accountId, undefined);
  }
});

test("a review limit keeps a header switch or a new active account", () => {
  const list = [{ ...options[0], disabledReason: "Busy" }, options[1]];
  assert.match(reviewLimitNotice(list, "card"), /Another account/);
  for (const account of ["board", undefined]) {
    const choice = startAccountChoice({
      options,
      picked: null,
      activeId: "board",
      cardAccount: undefined,
      boardDefault: null,
      review: { account, limitedAccountId: "card" },
    });
    assert.equal(choice.selectedId, "board");
    assert.equal(choice.accountId, undefined);
  }
});
