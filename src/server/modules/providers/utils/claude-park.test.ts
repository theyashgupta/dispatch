import assert from "node:assert/strict";
import test from "node:test";
import { idleAfterClear } from "../../../test-support/idle-after-clear.js";
import { readParkActivity } from "./claude-park.js";

void test("recognize a running tool, background work and the exit menu", () => {
  assert.ok(readParkActivity("  ⎿ Running…").tool);
  assert.ok(readParkActivity("✻ Waiting for 2 background tasks").background);
  assert.ok(readParkActivity("Background work is running").exitMenu);
  assert.deepEqual(readParkActivity("? for shortcuts"), {
    ready: true,
    draft: false,
    permission: false,
    dialog: false,
    busy: false,
    tool: false,
    background: false,
    exitMenu: false,
  });
});

void test("the park reader identifies the prompt, questions, permissions and work", () => {
  assert.equal(readParkActivity("? for shortcuts").ready, true);
  assert.equal(readParkActivity("? for shortcuts\na\nb\nc\nd\ne").ready, false);
  assert.equal(readParkActivity("❯ draft\n\n? for shortcuts").draft, true);
  assert.equal(readParkActivity("esc to interrupt").busy, true);
  assert.equal(
    readParkActivity("Do you want to proceed?\n❯ 1. Yes\n  2. No").permission,
    true,
  );
  assert.equal(
    readParkActivity("Choose a color\n❯ 1. Red\n  2. Blue\nEsc to cancel")
      .dialog,
    true,
  );
});

void test("warming up after /clear does not indicate a busy turn", () => {
  assert.equal(readParkActivity(idleAfterClear).busy, false);
});
