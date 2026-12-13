import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChainAccountState, ClaudeAccountSummary } from "./types.js";
import {
  accountOptions,
  FOLDER_MISSING_REASON,
  SIGNED_OUT_REASON,
  THRESHOLD_MOVE_NOTE,
} from "./account-options.js";

const now = new Date("2026-12-12T10:00:00Z");
const CLOCK = { hour: "numeric", minute: "2-digit" } as const;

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

test("two accounts with one display name keep one option each, told apart by id", () => {
  const both = accountOptions(
    [
      account("a", "available", { displayName: "Team" }),
      account("b", "available", { displayName: "Team" }),
    ],
    now,
  );
  assert.deepEqual(
    both.map((o) => [o.id, o.name]),
    [
      ["a", "Team"],
      ["b", "Team"],
    ],
  );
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

test("a pinned account at a threshold limit gets no move note, because the server keeps it", () => {
  const until = new Date(now.getTime() + 60_000).toISOString();
  const limited = (id: string) =>
    account(id, "limited", { limitedUntil: until, limitSource: "threshold" });
  const [pinned, other] = accountOptions(
    [limited("a"), limited("b")],
    now,
    "a",
  );
  assert.equal(pinned !== undefined && "preselectNote" in pinned, false);
  assert.match(pinned?.disabledReason ?? "", /^At its limit until /);
  assert.equal(other?.preselectNote, THRESHOLD_MOVE_NOTE);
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
