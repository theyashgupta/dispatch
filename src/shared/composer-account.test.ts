import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountResultNote,
  composerAccountView,
  markPickSeen,
  pickAfterSend,
  shownAccountNote,
} from "./composer-account.js";
import type { ClaudeAccountSummary } from "./types.js";

const CHAT = { sessionRuntime: "stream" } as const;
const TERMINAL = { tmuxSession: "dsp-1" } as const;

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
    sessionId: "s1",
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
      ["side", "Logged out"],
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

test("the control is hidden with no active session", () => {
  assert.equal(view({ sessionId: undefined }).hidden, true);
});

test("a session with no account id runs on the home login and shows Default", () => {
  const out = view({ accountId: undefined });
  assert.equal(out.hidden, false);
  assert.equal(out.selectedId, "default");
  assert.equal(out.selectedName, "Default");
});

test("while the list first loads the control hides, so it never flickers to a removed account", () => {
  assert.equal(view({ accounts: undefined }).hidden, true);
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
    accountResultNote({ ok: true, outcome: "recorded" }, "Team", TERMINAL),
    { text: "Saved. The next start or Resume uses Team.", error: false },
  );
});

test("a move on a chat stream names the next message, a terminal move says moved", () => {
  const moved = { ok: true, outcome: "moved" } as const;
  assert.equal(
    accountResultNote(moved, "Team", CHAT)?.text,
    "The next message runs on Team.",
  );
  assert.equal(
    accountResultNote(moved, "Team", TERMINAL)?.text,
    "Moved to Team.",
  );
});

test("a chat session open in a terminal moved in the terminal, so its note says moved", () => {
  assert.equal(
    accountResultNote({ ok: true, outcome: "moved" }, "Team", {
      sessionRuntime: "stream",
      tmuxSession: "dsp-1",
    })?.text,
    "Moved to Team.",
  );
});

test("a note shows only in its session and on the account it left or the one it names", () => {
  const note = { text: "Moved to Team.", error: false };
  const picked = { sessionId: "s1", fromId: "default", targetId: "team", note };
  const shown = (accountId: string, sessionId = "s1") =>
    shownAccountNote(picked, { sessionId, accountId });
  assert.equal(shown("default"), note);
  assert.equal(shown("team"), note);
  assert.equal(shown("side"), null);
  assert.equal(shown("team", "s2"), null);
  assert.equal(
    shownAccountNote(null, { sessionId: "s1", accountId: "team" }),
    null,
  );
});

test("a success note leaves the old account once the control showed the picked one, a refusal note does not", () => {
  const ok = { text: "The next message runs on Team.", error: false };
  const refusal = { text: "Refused.", error: true };
  const pick = (note: typeof ok, seenTarget: boolean) => ({
    sessionId: "s1",
    fromId: "default",
    targetId: "team",
    note,
    seenTarget,
  });
  const session = (accountId: string) => ({ sessionId: "s1", accountId });
  assert.equal(shownAccountNote(pick(ok, false), session("default")), ok);
  assert.equal(shownAccountNote(pick(ok, true), session("default")), null);
  assert.equal(shownAccountNote(pick(ok, true), session("team")), ok);
  assert.equal(
    shownAccountNote(pick(refusal, true), session("default")),
    refusal,
  );
});

test("a pick is marked seen only in its session on the picked account", () => {
  const pick = {
    sessionId: "s1",
    fromId: "default",
    targetId: "team",
    note: null,
  };
  assert.equal(
    markPickSeen(pick, { sessionId: "s1", accountId: "default" }),
    pick,
  );
  assert.equal(
    markPickSeen(pick, { sessionId: "s2", accountId: "team" }),
    pick,
  );
  const seen = markPickSeen(pick, { sessionId: "s1", accountId: "team" });
  assert.equal(seen?.seenTarget, true);
  assert.equal(
    markPickSeen(seen, { sessionId: "s1", accountId: "team" }),
    seen,
  );
  assert.equal(
    markPickSeen(null, { sessionId: "s1", accountId: "team" }),
    null,
  );
});

test("a queued or same answer gives no note, the card's pending line covers a queue", () => {
  for (const outcome of ["queued", "same"] as const) {
    assert.equal(accountResultNote({ ok: true, outcome }, "Team", CHAT), null);
  }
});

test("a refusal shows the message of the request glue as an error", () => {
  const message = "That card or account no longer exists.";
  assert.deepEqual(
    accountResultNote(
      { ok: false, error: "not-found", message },
      "Team",
      TERMINAL,
    ),
    { text: message, error: true },
  );
});

test("no success note uses a long dash", () => {
  for (const outcome of ["recorded", "moved"] as const) {
    for (const session of [CHAT, TERMINAL]) {
      const note = accountResultNote({ ok: true, outcome }, "Team", session);
      assert.ok(note !== null && !note.text.includes(LONG_DASH));
    }
  }
});

test("no view or note carries an email", () => {
  const out = JSON.stringify([
    view({ pendingId: "default" }),
    accountResultNote({ ok: true, outcome: "recorded" }, "Team", TERMINAL),
  ]);
  assert.doesNotMatch(out, /(team|default|side)@example\.com/);
});

test("a send ends the next-message note of a chat and leaves the note of a terminal", () => {
  const pick = {
    sessionId: "s1",
    fromId: "default",
    targetId: "team",
    note: { text: "The next message runs on Team.", error: false },
  };
  assert.equal(pickAfterSend(pick, CHAT), null);
  assert.equal(pickAfterSend(pick, { ...CHAT, ...TERMINAL }), pick);
  assert.equal(pickAfterSend(null, CHAT), null);
});
