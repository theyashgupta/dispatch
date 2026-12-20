import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { IDLE_PANE, installFakeTmux } from "../../test-support/fake-tmux.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { awaitReplReady, READY } = await import("./steps.js");

const DIALOG = (first: string, second: string): string =>
  ` Accessing workspace:\n\n Quick safety check: Is this a project you created or one you trust?\n\n ${first}\n   ${second}\n\n Enter to confirm · Esc to cancel\n`;

/**
 * Show a trust dialog on a fake pane, wait for readiness, and return the keys sent to it.
 */
async function keysFor(session: string, pane: string): Promise<string[]> {
  fake.reset({ [`pane.${session}`]: pane, [`next.${session}.1`]: IDLE_PANE });
  await awaitReplReady(session);
  return fs
    .readFileSync(path.join(fake.state, "calls.log"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("send-keys"))
    .map((line) => line.split("\t").at(-1) ?? "");
}

void test("a trust dialog that focuses No, exit gets Down before Enter", async () => {
  assert.deepEqual(
    await keysFor("trust-no", DIALOG("❯ No, exit", "Yes, I trust this folder")),
    ["Down", "Enter"],
  );
});

void test("a trust dialog that focuses Yes gets Enter only", async () => {
  assert.deepEqual(
    await keysFor(
      "trust-yes",
      DIALOG("❯ 1. Yes, I trust this folder", "2. No, exit"),
    ),
    ["Enter"],
  );
});

void test("READY matches every known footer", () => {
  for (const footer of [
    "  ? for shortcuts",
    "  ⏵⏵ bypass permissions on",
    "  (shift+tab to cycle)",
    '❯ Try "refactor <filepath>"\n────────────────\n  ⏸ manual mode on · ← for agents',
  ]) {
    assert.match(footer, READY);
  }
});

void test("READY does not match the trust dialog", () => {
  assert.doesNotMatch(DIALOG("❯ Yes, I trust this folder", "No, exit"), READY);
});

const choice = [
  "This session belongs to another account",
  "Started as first@example.com",
  "Logged in as second@example.com (Org)",
  "Exit Claude Code",
  "Change login",
  "Copy to second@example.com (Org) and continue",
  "Continue, and don't ask again for first@example.com → second@example.com (Org)",
  "enter to confirm · esc to exit",
].join("\n");

void test("a non-move start leaves the account choice untouched even with an earlier ready footer", async () => {
  const pane = IDLE_PANE + choice.replace("Exit Claude", "❯ Exit Claude");
  fake.reset({ "pane.owner": pane });
  await assert.rejects(awaitReplReady("owner"), /starting claude/);
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.doesNotMatch(calls, /send-keys/);
  assert.equal(calls.match(/capture-pane/g)?.length, 1);
});

void test("copy enabled selects only the copy row and stops on the confirmation", async () => {
  const confirmation = [
    "Resume from summary",
    "Copy this session to second@example.com (Org)?",
    "Continue",
    "❯ Go Back",
    "enter to confirm · esc to cancel",
  ].join("\n");
  fake.reset({
    "pane.copy": choice.replace("Exit Claude", "❯ Exit Claude"),
    "next.copy.1": choice.replace("Change login", "❯ Change login"),
    "next.copy.2": choice.replace("Copy to", "❯ Copy to"),
    "next.copy.3": confirmation,
    "next.copy.4": IDLE_PANE,
  });
  await assert.rejects(awaitReplReady("copy", true), /starting claude/);
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.deepEqual(
    calls
      .split("\n")
      .filter((line) => line.startsWith("send-keys"))
      .map((line) => line.split("\t").at(-1)),
    ["Down", "Down", "Enter"],
  );
  assert.equal(calls.match(/capture-pane/g)?.length, 4);
});

void test.after(() => env.cleanup());
