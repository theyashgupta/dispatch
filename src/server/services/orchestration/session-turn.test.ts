import type { Card } from "../../../shared/types.js";
import { holdTestPermission } from "../../test-support/held-question.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  forgetTurnState,
  onLimitSignal,
  paneTurnState,
  recordTurnEvent,
  recordedTurnState,
  resolveTurnState,
  turnStateOf,
} from "./session-turn.js";
import { setHooksRuntime } from "../../shared/config/index.js";

const PANES = new URL("../../test-support/fixtures/panes/", import.meta.url);
const pane = (name: string): string =>
  readFileSync(new URL(name, PANES), "utf8");
const IDLE_PANE = "> \n? for shortcuts";
const BUSY_PANE = "* Working... (esc to interrupt)";
const LIMIT_A =
  "Usage limit reached · continuing automatically at 10:40am · esc to cancel";
const LIMIT_A_SHORT = "Continuing automatically at 10:40am · esc to cancel";
const LIMIT_B = [
  "What do you want to do?",
  " ❯ 1. Switch to usage credits",
  "   2. Stop and wait for limit to reset",
].join("\n");
const LIMIT_B_WAIT_ONLY =
  " ❯ 1. Wait here, then continue automatically at 10:40am\n   2. Upgrade your plan";

void test("each hook event sets its state and other events change nothing", () => {
  const cases: [unknown, unknown, string][] = [
    ["UserPromptSubmit", undefined, "busy"],
    ["Stop", undefined, "idle"],
    ["StopFailure", "rate_limit", "limit"],
    ["StopFailure", "server_error", "idle"],
  ];
  for (const [event, error, expected] of cases) {
    const before = event === "UserPromptSubmit" ? "Stop" : "UserPromptSubmit";
    recordTurnEvent("c1", "s1", before, undefined);
    recordTurnEvent("c1", "s1", event, error);
    assert.equal(recordedTurnState("c1", "s1"), expected, String(event));
  }
  recordTurnEvent("c1", "s1", "PostToolUse", undefined);
  recordTurnEvent("c1", "s1", "PreToolUse", undefined);
  assert.equal(recordedTurnState("c1", "s1"), "idle");
  assert.equal(recordedTurnState("c1", "s2"), "unknown", "per session");
});

void test("a session with no event since boot is unknown, and a reaped one reads unknown again", () => {
  assert.equal(recordedTurnState("fresh", "s"), "unknown");
  recordTurnEvent("fresh", "s", "Stop", undefined);
  forgetTurnState("fresh", "s");
  assert.equal(recordedTurnState("fresh", "s"), "unknown");
});

void test("the pane check reads busy, both limit surfaces, and idle", () => {
  assert.equal(paneTurnState(BUSY_PANE), "busy");
  assert.equal(paneTurnState(LIMIT_A), "limit");
  assert.equal(paneTurnState(LIMIT_A_SHORT), "limit");
  assert.equal(paneTurnState(LIMIT_B), "limit");
  assert.equal(paneTurnState(LIMIT_B_WAIT_ONLY), "limit");
  assert.equal(paneTurnState(IDLE_PANE), "idle");
  assert.equal(
    paneTurnState("continuing automatically"),
    "idle",
    "surface (a) needs both parts",
  );
});

void test("resolveTurnState truth table", () => {
  const rows: [string, string, boolean, string][] = [
    ["unknown", IDLE_PANE, false, "idle"],
    ["unknown", BUSY_PANE, false, "busy"],
    ["unknown", LIMIT_A, false, "limit"],
    ["idle", IDLE_PANE, false, "idle"],
    ["idle", BUSY_PANE, false, "busy"],
    ["idle", LIMIT_B, false, "limit"],
    ["busy", IDLE_PANE, false, "busy"],
    ["limit", IDLE_PANE, false, "limit"],
    ["busy", IDLE_PANE, true, "idle"],
    ["limit", IDLE_PANE, true, "idle"],
    ["idle", BUSY_PANE, true, "busy"],
    ["idle", LIMIT_A, true, "limit"],
  ];
  for (const [hook, pane, paneOnly, expected] of rows) {
    assert.equal(
      resolveTurnState(hook as never, pane, paneOnly),
      expected,
      `${hook} / ${pane.slice(0, 20)} / paneOnly=${paneOnly}`,
    );
  }
});

void test("turnStateOf ignores the hook state in pane channel mode", () => {
  recordTurnEvent("c9", "s9", "UserPromptSubmit", undefined);
  setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
  assert.equal(turnStateOf("c9", "s9", IDLE_PANE), "busy");
  setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
  assert.equal(turnStateOf("c9", "s9", IDLE_PANE), "idle");
  assert.equal(turnStateOf("c9", "s9", BUSY_PANE), "busy");
  setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
});

void test("a pane signals a limit once when it enters a surface, again only after it leaves, and never from a hook limit on an idle pane (U2-07)", () => {
  const signals: (string | null)[] = [];
  onLimitSignal((cardId, _sessionId, pane) => {
    if (cardId === "sig") signals.push(pane);
  });
  setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
  recordTurnEvent("sig", "s", "StopFailure", "rate_limit");
  assert.deepEqual(signals, [null]);
  assert.equal(turnStateOf("sig", "s", IDLE_PANE), "limit");
  assert.equal(turnStateOf("sig", "s", IDLE_PANE), "limit");
  assert.deepEqual(signals, [null], "hook limit on an idle pane");
  turnStateOf("sig", "s", `${LIMIT_A}\n${BUSY_PANE}`);
  assert.deepEqual(signals, [null], "busy pane with surface text");
  turnStateOf("sig", "s", LIMIT_A);
  turnStateOf("sig", "s", LIMIT_A);
  assert.deepEqual(signals, [null, LIMIT_A], "one signal per entry");
  turnStateOf("sig", "s", IDLE_PANE);
  turnStateOf("sig", "s", LIMIT_B);
  assert.deepEqual(signals, [null, LIMIT_A, LIMIT_B]);
});

void test("a recorded post-menu screen reads idle while the live surfaces still read limit", () => {
  assert.equal(paneTurnState(pane("limit-cancelled.txt")), "idle");
  assert.equal(paneTurnState(pane("auto-continue.txt")), "limit");
  assert.equal(paneTurnState(pane("auto-continue-3.txt")), "limit");
  assert.equal(paneTurnState(pane("limit-menu.txt")), "limit");
});

void test("a recorded stop holds until the next prompt, a send clear or a reaped session", async () => {
  const { recordTurnStopped, turnStopped, clearTurnStopped } =
    await import("./session-turn.js");
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { fakeBoardRepository } =
    await import("../../test-support/fake-board-repository.js");
  setBoardRepository(
    fakeBoardRepository({
      setTurnEnded: () => Promise.resolve(),
      setSessionStateIfSession: () => Promise.resolve(true),
    }),
  );
  await recordTurnStopped("c9", "s9");
  assert.equal(turnStopped("c9", "s9"), true);
  assert.equal(turnStopped("c9", "other"), false);
  recordTurnEvent("c9", "s9", "PostToolUse", undefined);
  assert.equal(turnStopped("c9", "s9"), true);
  recordTurnEvent("c9", "s9", "UserPromptSubmit", undefined);
  assert.equal(turnStopped("c9", "s9"), false);
  await recordTurnStopped("c9", "s9");
  clearTurnStopped("c9", "s9");
  assert.equal(turnStopped("c9", "s9"), false);
  await recordTurnStopped("c9", "s9");
  forgetTurnState("c9", "s9");
  assert.equal(turnStopped("c9", "s9"), false);
});

void test("a clear ends the turn without permission to erase a draft", async () => {
  const {
    recordSessionCleared,
    sessionCleared,
    clearSessionCleared,
    recordTurnStopped,
    turnStopped,
  } = await import("./session-turn.js");
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { fakeBoardRepository } =
    await import("../../test-support/fake-board-repository.js");
  setBoardRepository(
    fakeBoardRepository({
      setTurnEnded: () => Promise.resolve(),
      setSessionStateIfSession: () => Promise.resolve(true),
    }),
  );
  await recordTurnStopped("c", "s");
  await recordSessionCleared("c", "s");
  assert.equal(recordedTurnState("c", "s"), "idle");
  assert.equal(sessionCleared("c", "s"), true);
  assert.equal(sessionCleared("c", "other"), false);
  assert.equal(turnStopped("c", "s"), false);
  recordTurnEvent("c", "s", "UserPromptSubmit", undefined);
  assert.equal(sessionCleared("c", "s"), false);
  await recordSessionCleared("c", "s");
  clearSessionCleared("c", "s");
  assert.equal(sessionCleared("c", "s"), false);
  await recordSessionCleared("c", "s");
  forgetTurnState("c", "s");
  assert.equal(sessionCleared("c", "s"), false);
});

void test("an idle pane with a held permission is busy", async (t) => {
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { fakeBoardRepository } =
    await import("../../test-support/fake-board-repository.js");
  setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
  setBoardRepository(
    fakeBoardRepository({
      getCard: (id) =>
        ({
          id,
          activeSessionId: "held",
          sessions: [{ id: "held", tmuxSession: "dsp-held" }],
        }) as unknown as Card,
    }),
  );
  assert.equal(turnStateOf("card", "held", IDLE_PANE), "idle");
  const held = await holdTestPermission(t, "card", "held");
  assert.deepEqual(held.replies, []);
  assert.equal(turnStateOf("card", "held", IDLE_PANE), "busy");
});
