import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../../test-support/fixtures.js";

const env = isolateEnv();
const { verdictOf } = await import("./watch-verdict.js");
after(() => env.cleanup());

const IDLE_PANE =
  "⏺ Done.\n✻ Worked for 6s · done 4:01 AM\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";
const BUSY_PANE = "✻ Working… (3s)\n❯ \n  esc to interrupt\n";

const TRUST_PANE = [
  " Accessing workspace:",
  "",
  " /invented/work",
  "",
  " Quick safety check: Is this a project you trust?",
  "",
  " ❯ No, exit",
  "   Yes, I trust this folder",
  "",
  " enter to confirm · esc to cancel",
].join("\n");

const base = {
  lost: false,
  paneGone: false,
  listed: true,
  entry: null,
  pane: null,
  shellAtPrompt: false,
  hook: { turn: "unknown", pending: false, checkArmed: false },
} as const;
const read = (rest: Partial<Parameters<typeof verdictOf>[0]>) =>
  verdictOf({ ...base, ...rest });
const ended = { turn: "ended", pending: false, checkArmed: false } as const;

void test("a dead process is stopped, and a lost card too", () => {
  assert.equal(read({ paneGone: true })?.state, "stopped");
  assert.equal(read({ lost: true })?.reason, "Claude is not running");
});

void test("the session list gives busy and idle, and nothing for an entry with no status", () => {
  assert.equal(read({ entry: { status: "busy" } })?.state, "busy");
  assert.equal(read({ entry: { status: "idle" } })?.state, "idle");
  assert.equal(read({ entry: {} }), null);
});

void test("a waiting entry is a dialog with its reason and beats a busy pane", () => {
  const verdict = read({
    entry: { status: "waiting", waitingFor: "permission prompt" },
    pane: BUSY_PANE,
  });
  assert.deepEqual(verdict, {
    state: "dialog",
    reason: "Waiting: permission prompt",
  });
});

void test("a missing entry with the trust dialog on the pane is a dialog", () => {
  assert.equal(read({ pane: TRUST_PANE })?.state, "dialog");
});

void test("a missing entry with a shell at its prompt is stopped, also under old dialog text", () => {
  assert.equal(
    read({ shellAtPrompt: true, pane: IDLE_PANE })?.state,
    "stopped",
  );
  assert.equal(
    read({ shellAtPrompt: true, pane: TRUST_PANE })?.state,
    "stopped",
  );
});

void test("a null list falls back to the hook, then to the pane", () => {
  const down = { listed: false } as const;
  assert.equal(
    read({ ...down, hook: { ...ended, turn: "running" } })?.state,
    "busy",
  );
  assert.equal(
    read({ ...down, hook: { ...ended, turn: "prompted" } })?.state,
    "busy",
  );
  assert.equal(read({ ...down, hook: ended }), null);
  assert.equal(read({ ...down, hook: ended, pane: IDLE_PANE })?.state, "idle");
  assert.equal(
    read({ ...down, hook: { ...ended, pending: true }, pane: IDLE_PANE }),
    null,
  );
  assert.equal(
    read({ ...down, hook: { ...ended, checkArmed: true }, pane: IDLE_PANE }),
    null,
  );
  assert.equal(read({ ...down, hook: ended, pane: BUSY_PANE })?.state, "busy");
});

void test("the pane text alone never gives idle", () => {
  assert.equal(read({ pane: IDLE_PANE }), null);
  assert.equal(read({ listed: false, pane: IDLE_PANE }), null);
  assert.equal(read({ pane: BUSY_PANE })?.state, "busy");
});

void test("an unknown reading gives null", () => {
  assert.equal(read({ listed: false }), null);
});

void test("trust text far above a busy spinner is busy, and the real trust pane is still a dialog", () => {
  const scrolled = [TRUST_PANE, "", "⏺ Reading files", BUSY_PANE].join("\n");
  assert.equal(read({ pane: scrolled })?.state, "busy");
  assert.equal(read({ pane: TRUST_PANE })?.state, "dialog");
});
