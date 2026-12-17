import test from "node:test";
import assert from "node:assert/strict";
import {
  hasPermissionChoice,
  isAccountCopyConfirmation,
  readAccountCopyChoice,
} from "./claude-account-dialog.js";

const DIALOG = [
  "∷ Your organization may apply global configuration to Claude Code. These settings are centrally managed by your IT administrator.",
  "─".repeat(200),
  "  This session belongs to another account",
  "  Started as    first@example.com",
  "  Logged in as  second@example.com (Org)",
  "  ❯ Exit Claude Code",
  "    Change login",
  "    Copy to second@example.com (Org) and continue",
  "    Continue, and don't ask again for first@example.com → second@example.com (Org)",
  "  enter to confirm · esc to exit",
].join("\n");

/** Move the pointer of the real dialog capture to the row that starts with `row`. */
function pointerOn(row: string): string {
  return DIALOG.replace("  ❯ Exit Claude Code", "    Exit Claude Code").replace(
    `    ${row}`,
    `  ❯ ${row}`,
  );
}

void test("the real dialog gives the pointer row and the copy row", () => {
  assert.deepEqual(readAccountCopyChoice(DIALOG), { cursor: 0, copyRow: 2 });
});

void test("the pointer on the copy row or on the row under it reads as that row", () => {
  assert.deepEqual(readAccountCopyChoice(pointerOn("Copy to")), {
    cursor: 2,
    copyRow: 2,
  });
  assert.deepEqual(readAccountCopyChoice(pointerOn("Continue, and")), {
    cursor: 3,
    copyRow: 2,
  });
});

void test("a pane that is not exactly the known dialog reads as null", () => {
  const variants = [
    "❯ \n  ? for shortcuts",
    DIALOG.replace(/.*Copy to.*\n/, ""),
    DIALOG.replace("  enter to confirm · esc to exit", ""),
    DIALOG.replace("    Change login", "    Change login\n    Sign out"),
    DIALOG.replace("    Change login", "  ❯ Change login"),
    DIALOG.replace("Copy to second", "Move to second"),
    `${DIALOG}\n❯ \n  ? for shortcuts`,
    DIALOG.replace("  ❯ Exit Claude Code", "    Exit Claude Code"),
  ];
  for (const pane of variants) {
    assert.equal(readAccountCopyChoice(pane), null, pane);
  }
});

void test("the history sharing confirmation is active only at the bottom of the pane", () => {
  const pane = [
    "? for shortcuts",
    "  Copy this session to team@example.com (Example Org)?",
    "  Continuing this conversation in a new account shares its history, including the files that Claude read, with that account. Its organization's admins may be able to read it.",
    "    Continue",
    "  ❯ Go Back",
    "  enter to confirm · esc to cancel",
  ].join("\n");
  assert.equal(isAccountCopyConfirmation(pane), true);
  assert.equal(
    isAccountCopyConfirmation(pane + "\n❯ \n? for shortcuts"),
    false,
  );
  assert.equal(isAccountCopyConfirmation(DIALOG), false);
});

void test("a permission question requires a selected row", () => {
  assert.equal(hasPermissionChoice("Allow this command?"), false);
  assert.equal(
    hasPermissionChoice("Allow this command?\n❯ 1. Yes\n  2. No"),
    true,
  );
});
