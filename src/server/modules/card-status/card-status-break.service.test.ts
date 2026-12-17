import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { PendingEntry } from "./index.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
await import("../../store/board-repository.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const {
  dialogOpened,
  forgetCardStatus,
  paneMarkerGone,
  paneMarkerSeen,
  paneOutputSeen,
  startCardStatus,
  subagentEnded,
  supervisorStopped,
  toolFinished,
  turnEnded,
  turnStarted,
} = await import("./index.js");
const { factsSeq, hookViewOf } = await import("./card-status.service.js");
const { parseLastMarker, sameMarkerKey } =
  await import("../../adapters/markers/parse.js");
const { endedReason } = await import("./utils/index.js");
const { CONTINUED_TURN, BACKGROUND_SHELL } =
  await import("../../test-support/turn-end-events.js");
const { CONTINUE_LEADS, RESUME_PROBE_LINE } =
  await import("../../../shared/dispatch-lines.js");

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
mock.timers.enable({ apis: ["setTimeout"] });

const DELAY = 5_000;
const LEAD = "Turn ended with no known status";
const obs = (id: string, text: string) => console.log(`OBS ${id}: ${text}`);

let stopStatus: (() => void) | undefined;
afterEach(() => stopStatus?.());

function wire(
  answers: (string | null | Error)[],
  dispatchWorks: () => boolean = () => false,
) {
  const seen = { reads: 0, ids: [] as string[] };
  stopStatus = startCardStatus({
    readSession: (_ref, id) => {
      const answer = answers[Math.min(seen.reads, answers.length - 1)];
      seen.reads += 1;
      seen.ids.push(id);
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(answer === null ? null : { status: answer });
    },
    dispatchWorks,
  });
  return seen;
}

function wireGate() {
  const gates: ((s: { status: string }) => void)[] = [];
  const seen = { reads: 0 };
  stopStatus = startCardStatus({
    readSession: () => {
      seen.reads += 1;
      return new Promise((resolve) => gates.push(resolve));
    },
    dispatchWorks: () => false,
  });
  return { seen, gates };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await store.clearNotice("no-such-card");
  }
}
async function pass(ms: number): Promise<void> {
  mock.timers.tick(ms);
  await settle();
}

async function startedCard(title: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = () => store.getCard(created.id)!;
  const ref = { cardId: created.id, sessionId: card().activeSessionId! };
  const notices = () =>
    store
      .listEvents(DEFAULT_BOARD_KEY, created.id, 50)
      .filter((e) => /^status_/.test(e.type)).length;
  return { ref, card, notices };
}

const end = (
  text: string,
  rest: {
    promptId?: string;
    claudeSessionId?: string | undefined;
    tasks?: PendingEntry[] | undefined;
    wakes?: PendingEntry[] | undefined;
  } = {},
) => ({
  text,
  promptId: undefined,
  claudeSessionId: "conv-1",
  tasks: [],
  wakes: [],
  ...rest,
});
const hook = (
  ref: { cardId: string; sessionId: string },
  name: string,
  rest: Record<string, unknown> = {},
) =>
  applyHookEvent(ref.cardId, ref.sessionId, {
    session_id: "conv-invented-1",
    hook_event_name: name,
    ...rest,
  });
const nothing = { background_tasks: [], session_crons: [] };
const ASK = "DISPATCH_STATUS: NEEDS_INPUT - pick a name";
const DONE = "DISPATCH_STATUS: DONE - x";

void test("R1 stop then prompt inside 5 s", async () => {
  for (const prompt of ["go on", "<task-notification>\n<x>"]) {
    const seen = wire(["idle"]);
    const { ref, card, notices } = await startedCard("r1");
    await turnEnded(ref, end("Text."));
    await pass(4999);
    await turnStarted(ref, prompt);
    await pass(10000);
    assert.equal(seen.reads, 0);
    assert.equal(card().column, "in_progress");
    assert.equal(card().notice, undefined);
    assert.equal(notices(), 0);
    stopStatus?.();
  }
});

void test("R2 prompt during the list read", async () => {
  const { seen, gates } = wireGate();
  const { ref, card, notices } = await startedCard("r2");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(seen.reads, 1);
  await turnStarted(ref, "go");
  gates[0]({ status: "idle" });
  await settle();
  assert.equal(card().column, "in_progress");
  assert.equal(card().notice, undefined);
  assert.equal(notices(), 0);
});

void test("R3 two stops, old read answers late", async () => {
  const { seen, gates } = wireGate();
  const { ref, card, notices } = await startedCard("r3");
  await turnEnded(ref, end("One."));
  await pass(DELAY);
  await hook(ref, "PostToolUse", { tool_name: "Bash" });
  await turnEnded(ref, end("Two."));
  await pass(DELAY);
  assert.equal(seen.reads, 2);
  gates[0]({ status: "idle" });
  await settle();
  assert.equal(card().column, "in_progress");
  assert.equal(notices(), 0);
  gates[1]({ status: "busy" });
  await settle();
  assert.equal(card().column, "in_progress");
});

void test("R4 session forgotten during the list read", async () => {
  const { gates } = wireGate();
  const { ref, card } = await startedCard("r4");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  forgetCardStatus(ref.cardId, ref.sessionId);
  gates[0]({ status: "idle" });
  await settle();
  assert.equal(card().column, "in_progress");
  await turnStarted(ref, "new");
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end(DONE));
  assert.equal(card().column, "agent_done");
});

void test("R5 forget while the timer waits", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("r5");
  await turnEnded(ref, end("Text."));
  forgetCardStatus(ref.cardId, ref.sessionId);
  await pass(10000);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
});

void test("R6 check never armed", async () => {
  const bodies: Record<string, unknown>[] = [
    { session_id: undefined },
    { session_id: "not a valid id!" },
    { background_tasks: undefined, session_crons: [] },
  ];
  for (const [i, extra] of bodies.entries()) {
    const seen = wire(["idle"]);
    const { ref, card } = await startedCard(`r6-${i}`);
    const before = card().statusReason;
    await hook(ref, "Stop", {
      last_assistant_message: "Text.",
      ...nothing,
      ...extra,
    });
    await pass(10000);
    assert.equal(seen.reads, 0, `body ${i}`);
    assert.equal(card().column, "in_progress", `body ${i}`);
    assert.equal(card().statusReason, before);
    stopStatus?.();
  }
});

void test("R7a SessionStart after Stop starts no idle check and keeps in_progress", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("r7a");
  await hook(ref, "Stop", { last_assistant_message: "Text.", ...nothing });
  await hook(ref, "SessionStart", { source: "startup" });
  await pass(10000);
  obs("R7a", `reads=${seen.reads} column=${card().column}`);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
});

void test("R7b subagent event after Stop does not cancel", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("r7b");
  await hook(ref, "Stop", { last_assistant_message: "Text.", ...nothing });
  await hook(ref, "PostToolUse", { tool_name: "Bash", agent_id: "sub-1" });
  await pass(10000);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "needs_input");
});

void test("L1 loop order", async () => {
  const seen = wire(["idle"]);
  const { ref, card, notices } = await startedCard("l1");
  const [prompt, stop1, tool, stop2] = CONTINUED_TURN;
  await applyHookEvent(ref.cardId, ref.sessionId, prompt);
  await applyHookEvent(ref.cardId, ref.sessionId, stop1);
  await pass(1000);
  await applyHookEvent(ref.cardId, ref.sessionId, tool);
  await applyHookEvent(ref.cardId, ref.sessionId, tool);
  await applyHookEvent(ref.cardId, ref.sessionId, stop2);
  assert.equal(card().column, "in_progress");
  await pass(DELAY);
  assert.equal(card().column, "needs_input");
  assert.equal(card().notice?.key, "turn_ended");
  assert.equal(notices(), 1);
  assert.ok(seen.reads <= 2);
  obs("L1", `reads=${seen.reads}`);
});

void test("L2 loop with a status word", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("l2");
  const stop = (active: boolean) =>
    hook(ref, "Stop", {
      prompt_id: "p1",
      stop_hook_active: active,
      last_assistant_message: "DISPATCH_STATUS: DONE - first",
      ...nothing,
    });
  await stop(false);
  assert.equal(card().column, "agent_done");
  await hook(ref, "PostToolUse", { tool_name: "Bash" });
  assert.equal(card().column, "in_progress");
  await stop(true);
  assert.equal(card().column, "agent_done");
  assert.equal(card().notice?.repeat, true);
  const rows = store
    .listEvents(DEFAULT_BOARD_KEY, ref.cardId, 50)
    .filter((e) => /^status_/.test(e.type)).length;
  obs("L2", `rows=${rows}`);

  const b = await startedCard("l2b");
  const stopB = () =>
    hook(b.ref, "Stop", {
      prompt_id: "p1",
      last_assistant_message: "DISPATCH_STATUS: DONE - first",
      ...nothing,
    });
  await stopB();
  const n = b.notices();
  await stopB();
  assert.equal(b.notices(), n);
});

void test("L3 background shell replay", async () => {
  const seen = wire(["idle"]);
  const { ref, card, notices } = await startedCard("l3");
  for (const [i, step] of BACKGROUND_SHELL.entries()) {
    await applyHookEvent(ref.cardId, ref.sessionId, step);
    if (i === 2) {
      await pass(DELAY * 2);
      assert.equal(card().column, "in_progress");
      assert.equal(seen.reads, 0);
    }
  }
  await pass(DELAY);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "needs_input");
  assert.equal(notices(), 1);
});

void test("L4 wake only, then wake fires", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("l4");
  await turnEnded(ref, end("Text.", { wakes: [{ id: "w" }] }));
  await pass(DELAY * 2);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
  await turnStarted(ref, "<task-notification>");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "needs_input");
  const b = await startedCard("l4b");
  await turnEnded(b.ref, end("T.", { tasks: undefined }));
  await pass(DELAY * 2);
  assert.equal(seen.reads, 1);
  assert.equal(b.card().column, "in_progress");
});

void test("D1 queued prompt during a dialog", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("d1");
  await dialogOpened(ref, "AskUserQuestion", "t1");
  await turnStarted(ref, "first");
  await turnStarted(ref, "second");
  await pass(60000);
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "waiting on AskUserQuestion");
  assert.notEqual(card().notice, undefined);
  await toolFinished(ref, { pause: true, failed: false });
  assert.equal(card().column, "in_progress");
  assert.equal(card().notice, undefined);
});

void test("D2 pane output during a dialog (SUSPECT)", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("d2");
  await dialogOpened(ref, "AskUserQuestion", "t1");
  const moved = await paneOutputSeen(ref);
  obs("D2", `moved=${moved} column=${card().column}`);
  assert.equal(card().column, "needs_input");
});

void test("D3 stop while a dialog fact is set", async () => {
  wire(["idle"]);
  const a = await startedCard("d3a");
  await dialogOpened(a.ref, "AskUserQuestion", "t1");
  await turnEnded(a.ref, end("Plain text."));
  await pass(DELAY);
  assert.equal(a.card().column, "needs_input");
  assert.equal(a.card().statusReason, `${LEAD}: Plain text.`);
  const b = await startedCard("d3b");
  await dialogOpened(b.ref, "AskUserQuestion", "t1");
  await turnEnded(b.ref, end(DONE));
  assert.equal(b.card().column, "agent_done");
  const c = await startedCard("d3c");
  await dialogOpened(c.ref, "AskUserQuestion", "t1");
  forgetCardStatus(c.ref.cardId, c.ref.sessionId);
  await hook(c.ref, "PostToolUse", { tool_name: "AskUserQuestion" });
  assert.equal(c.card().column, "in_progress");
});

void test("D4 supervisor stop vs turn end", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("d4");
  await supervisorStopped(ref, "waits");
  await turnEnded(ref, end("Plain."));
  await pass(10000);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "needs_input");
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnEnded(ref, end("Plain again."));
  await pass(DELAY);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "needs_input");
  const b = await startedCard("d4b");
  await supervisorStopped(b.ref, "waits");
  await turnStarted(b.ref, "user");
  assert.equal(b.card().column, "in_progress");
});

void test("N1 the same status word after a turn that ended with no word is not marked as a repeat", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("n1");
  const keys: string[] = [];
  const snap = () =>
    keys.push(`${card().notice?.key}|repeat=${card().notice?.repeat}`);
  await turnEnded(ref, end(ASK, { promptId: "a" }));
  snap();
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnStarted(ref, "<task-notification>");
  await turnEnded(ref, end("Plain."));
  await pass(DELAY);
  snap();
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnStarted(ref, "<task-notification>");
  await turnEnded(ref, end(ASK, { promptId: "b" }));
  snap();
  obs("N1", keys.join(" ; "));
  assert.deepEqual(
    keys.map((k) => k.split("|")[1]),
    ["repeat=undefined", "repeat=undefined", "repeat=undefined"],
  );
});

void test("N2 reply kinds", async () => {
  wire(["idle"]);
  const rows: [string, string | undefined | null, boolean][] = [
    ["a", null, true],
    ["b", "<task-notification>\nx", true],
    ["c1", Object.values(CONTINUE_LEADS)[0], true],
    ["c2", RESUME_PROBE_LINE, true],
    ["d", "ok go", false],
    ["e", undefined, false],
  ];
  for (const [id, prompt, repeat] of rows) {
    const { ref, card } = await startedCard(`n2-${id}`);
    await turnEnded(ref, end(ASK, { promptId: "a" }));
    if (prompt !== null) await turnStarted(ref, prompt);
    await turnEnded(ref, end(ASK, { promptId: "b" }));
    obs("N2", `${id} repeat=${card().notice?.repeat}`);
    assert.equal(card().notice?.repeat === true, repeat, id);
  }
});

void test("N3 turn_ended text changes", async () => {
  wire(["idle"]);
  const { ref, card, notices } = await startedCard("n3");
  await turnEnded(ref, end("First."));
  await pass(DELAY);
  await turnEnded(ref, end("Second."));
  await pass(DELAY);
  obs("N3", `notice=${JSON.stringify(card().notice)} rows=${notices()}`);
  assert.equal(card().notice?.repeat, true);
  assert.equal(card().statusReason, `${LEAD}: Second.`);
  assert.equal(notices(), 2);
});

const parse = (t: string) => parseLastMarker(t);

void test("M1 wrappers and case", () => {
  const rows = [
    "**DISPATCH_STATUS: DONE** - x",
    "**DISPATCH_STATUS: DONE - x**",
    "__DISPATCH_STATUS: done__ - x",
    "`DISPATCH_STATUS: needs_input` - x",
    "DISPATCH_STATUS: DONE: x",
    "DISPATCH_STATUS: DONE:x",
    "DISPATCH_STATUS:DONE - x",
    "DISPATCH_STATUS: DONE - x\r\n",
    "⏺ DISPATCH_STATUS: DONE - x",
  ];
  for (const row of rows) {
    const m = parse(row);
    assert.ok(m, row);
    assert.equal(m.reason, "x", row);
  }
});

void test("M2 not a marker", () => {
  const rows = [
    "> DISPATCH_STATUS: DONE - x",
    "- DISPATCH_STATUS: DONE - x",
    "I will print DISPATCH_STATUS: DONE when ready",
    "DISPATCH_STATUS : DONE",
    "DISPATCH_STATUS: DONEZO",
    "DISPATCH_STATUS: DONE_x",
    "DISPATCH_STATUS: DONE - x".replace("S", "С"),
  ];
  const bad = rows.filter((r) => parse(r) !== null);
  assert.deepEqual(bad, []);
});

void test("M2 a marker inside a fenced code block is parsed as a marker", () => {
  assert.deepEqual(parse("```\nDISPATCH_STATUS: DONE - x\n```"), {
    kind: "DONE",
    reason: "x",
  });
});

void test("M3 placeholder and echo", () => {
  const T1 = "DISPATCH_STATUS: DONE - <one-line summary>";
  const T2 = "DISPATCH_STATUS: NEEDS_INPUT - <one-line reason>";
  assert.equal(parse(`${T1}\n${T2}`), null);
  assert.equal(parse("**DISPATCH_STATUS: DONE - <one-line summary>**"), null);
  assert.equal(
    parse(`DISPATCH_STATUS: DONE - real\n${T1}\n${T2}`)?.reason,
    "real",
  );
  assert.equal(
    parse(`${T1}\n${T2}\nDISPATCH_STATUS: DONE - real`)?.reason,
    "real",
  );
  obs("M3-endedReason", endedReason(`${T1}\n${T2}`));
});

void test("M4 wrapped reason lines join, a bullet line ends the reason, a bare or glued DONE parses", () => {
  assert.equal(
    parse("DISPATCH_STATUS: NEEDS_INPUT - a\nDISPATCH_STATUS: DONE - b")?.kind,
    "DONE",
  );
  assert.deepEqual(
    parse("DISPATCH_STATUS: NEEDS_INPUT - one\ntwo\nthree\n\nprose"),
    { kind: "NEEDS_INPUT", reason: "one two three" },
  );
  assert.deepEqual(parse("DISPATCH_STATUS: NEEDS_INPUT - one\n⏺ next"), {
    kind: "NEEDS_INPUT",
    reason: "one",
  });
  assert.deepEqual(parse("DISPATCH_STATUS: DONE"), {
    kind: "DONE",
    reason: "",
  });
  assert.deepEqual(parse("DISPATCH_STATUS: DONE-ish"), {
    kind: "DONE",
    reason: "ish",
  });
});

void test("M5 unknown word", () => {
  assert.equal(
    endedReason("DISPATCH_STATUS: FIXES PUSHED - round two"),
    `${LEAD}: FIXES PUSHED - round two`,
  );
  assert.equal(endedReason("DISPATCH_STATUS: WORKING"), `${LEAD}: WORKING`);
  const long = endedReason(`DISPATCH_STATUS: ${"a".repeat(400)}`);
  assert.equal(Array.from(long.slice(LEAD.length + 2)).length, 200);
  assert.ok(long.endsWith("…"));
  const emoji = endedReason(`DISPATCH_STATUS: ${"😀".repeat(300)}`);
  assert.equal(
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(
      emoji,
    ),
    false,
  );
  assert.equal(endedReason("  \n \n"), LEAD);
  assert.equal(endedReason(undefined), LEAD);
  assert.equal(
    endedReason("DISPATCH_STATUS: FIXES PUSHED\nlater prose\nmore"),
    `${LEAD}: FIXES PUSHED`,
  );
});

void test("K1 hook first, pane second", async () => {
  wire(["idle"]);
  const { ref, card, notices } = await startedCard("k1");
  await turnEnded(
    ref,
    end("**DISPATCH_STATUS: NEEDS_INPUT - pick a *name***", { promptId: "p" }),
  );
  const n0 = notices();
  const key = card().sessions?.find((s) => s.id === ref.sessionId)?.lastMarker;
  obs("K1", `storedKey=${key} rows=${n0}`);
  for (const k of ["NEEDS_INPUT pick a name", "NEEDS_INPUT pick a"]) {
    assert.equal(sameMarkerKey(k, key), true, k);
    await paneMarkerSeen(ref, {
      column: "needs_input",
      reason: "pick a name",
      key: k,
    });
    obs(
      "K1",
      `after ${k}: rows=${notices()} notice=${JSON.stringify(card().notice)}`,
    );
  }
  assert.equal(notices(), n0);
});

void test("K2 pane first, hook second", async () => {
  wire(["idle"]);
  const { ref, card, notices } = await startedCard("k2");
  await paneMarkerSeen(ref, {
    column: "needs_input",
    reason: "pick a name",
    key: "NEEDS_INPUT pick a name",
  });
  await turnEnded(
    ref,
    end("**DISPATCH_STATUS: NEEDS_INPUT - pick a *name***", { promptId: "n" }),
  );
  obs("K2", `notice=${JSON.stringify(card().notice)} rows=${notices()}`);
  assert.equal(card().notice?.repeat, true);
  await paneMarkerGone(ref);
  await paneMarkerSeen(ref, {
    column: "needs_input",
    reason: "pick a name",
    key: "NEEDS_INPUT pick a name",
  });
  assert.equal(card().notice?.repeat, true);
});

void test("K3 a tool end moves a pane DONE card to in_progress and the same pane line moves it back", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("k3");
  const seen = { column: "agent_done" as const, reason: "x", key: "DONE x" };
  await paneMarkerSeen(ref, seen);
  const a = card().column;
  await toolFinished(ref, { pause: false, failed: false });
  const b = card().column;
  await paneMarkerSeen(ref, seen);
  assert.deepEqual(
    [a, b, card().column],
    ["agent_done", "in_progress", "agent_done"],
  );
  await store.moveCardManual(ref.cardId, "done");
  await paneMarkerSeen(ref, { ...seen, key: "DONE y" });
  assert.equal(card().column, "done");
});

void test("G2 DONE leaves a working sibling in progress and the sibling can request input after the other session is forgotten", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("g2");
  const reserved = await store.reserveNewSession(ref.cardId, card().identifier);
  assert.ok(reserved);
  await store.completeStart(ref.cardId, reserved.sessionId, {
    workspacePath: "/tmp/ws-g2b",
    tmuxSession: "dsp-g2b",
    branch: "g2b",
  });
  const a = { cardId: ref.cardId, sessionId: ref.sessionId };
  const b = { cardId: ref.cardId, sessionId: reserved.sessionId };
  await turnStarted(a, "go");
  await turnStarted(b, "go");
  await turnEnded(b, end(DONE));
  assert.equal(card().column, "in_progress");
  forgetCardStatus(b.cardId, b.sessionId);
  await turnEnded(a, end(ASK));
  assert.equal(card().column, "needs_input");
});

void test("G3 two sessions, checks do not mix", async () => {
  const seen = wire(["idle", "busy"]);
  const { ref, card } = await startedCard("g3");
  const reserved = await store.reserveNewSession(ref.cardId, card().identifier);
  assert.ok(reserved);
  await store.completeStart(ref.cardId, reserved.sessionId, {
    workspacePath: "/tmp/ws-g3b",
    tmuxSession: "dsp-g3b",
    branch: "g3b",
  });
  const b = { cardId: ref.cardId, sessionId: reserved.sessionId };
  await turnEnded(ref, end("A.", { claudeSessionId: "conv-a" }));
  await turnEnded(b, end("B.", { claudeSessionId: "conv-b" }));
  await pass(DELAY);
  obs("G3", `ids=${seen.ids.join(",")} column=${card().column}`);
  assert.deepEqual(seen.ids.sort(), ["conv-a", "conv-b"]);
});

void test("X2 facts lost on restart", async () => {
  wire(["idle"]);
  const a = await startedCard("x2a");
  await turnEnded(a.ref, end(DONE));
  forgetCardStatus(a.ref.cardId, a.ref.sessionId);
  await toolFinished(a.ref, { pause: false, failed: false });
  assert.equal(a.card().column, "agent_done");
  const b = await startedCard("x2b");
  await turnEnded(b.ref, end("Plain."));
  await pass(DELAY);
  assert.equal(b.card().column, "needs_input");
  forgetCardStatus(b.ref.cardId, b.ref.sessionId);
  await turnStarted(b.ref, "user");
  assert.equal(b.card().column, "in_progress");
  const c = await startedCard("x2c");
  await turnEnded(c.ref, end(ASK, { promptId: "p" }));
  forgetCardStatus(c.ref.cardId, c.ref.sessionId);
  await turnEnded(c.ref, end(ASK, { promptId: "p" }));
  obs("X2c", `notice=${JSON.stringify(c.card().notice)}`);
  assert.equal(c.card().notice?.repeat, true);
  const d = await startedCard("x2d");
  await store.moveCardManual(d.ref.cardId, "in_review");
  await turnStarted(d.ref, "user");
  obs("X2d", `in_review+prompt -> ${d.card().column}`);
  await store.moveCardManual(d.ref.cardId, "in_review");
  await turnEnded(d.ref, end("Plain."));
  await pass(DELAY);
  obs("X2d", `in_review+idle -> ${d.card().column}`);
  assert.equal(d.card().column, "in_review");
});

void test("X3 write failure leaves a stuck fact (SUSPECT)", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  const seen = wire(["idle"], () => true);
  const { ref, card } = await startedCard("x3");
  await dialogOpened(ref, "AskUserQuestion", "t1");
  await turnEnded(ref, end("Plain."));
  assert.equal(card().column, "needs_input");
  const flip = mock.method(store, "flipBack", () =>
    Promise.reject(new Error("boom")),
  );
  await pass(DELAY);
  flip.mock.restore();
  obs(
    "X3",
    `reads=${seen.reads} flipCalls=${flip.mock.callCount()} column=${card().column}`,
  );
  stopStatus?.();
  wire(["idle"], () => false);
  await turnStarted(ref, "again");
  await turnEnded(ref, end(DONE));
  warn.mock.restore();
  obs("X3", `after DONE: column=${card().column}`);
  assert.equal(card().column, "agent_done");
});

void test("X3b dispatchWorks throws", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  wire(["idle"], () => {
    throw new Error("registry down");
  });
  const { ref, card } = await startedCard("x3b");
  await turnEnded(ref, end("Plain."));
  await pass(DELAY);
  warn.mock.restore();
  obs("X3b", `column=${card().column}`);
  await turnStarted(ref, "again");
  await turnEnded(ref, end(DONE));
  assert.equal(card().column, "agent_done");
});

const sub = (id: string, description = id): PendingEntry => ({
  id,
  type: "agent",
  description,
});
const pendingStored = (
  card: () => ReturnType<typeof store.getCard>,
  ref: { sessionId: string },
) => card()?.sessions?.find((s) => s.id === ref.sessionId)?.pendingWork;
const eventCount = (cardId: string) =>
  store.listEvents(DEFAULT_BOARD_KEY, cardId, 200).length;

void test("A5 two subagent ends fired together leave no pending work and no dead entry", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("a5");
  await turnEnded(ref, end("Runs.", { tasks: [sub("a"), sub("b")] }));
  await Promise.all([
    subagentEnded(ref, { agentId: "a", tasks: [sub("b")], wakes: [] }),
    subagentEnded(ref, { agentId: "b", tasks: [sub("a")], wakes: [] }),
  ]);
  assert.equal(pendingStored(card, ref), undefined);
  assert.equal(hookViewOf(ref).pending, false);
  assert.equal(hookViewOf(ref).checkArmed, false);
  await pass(DELAY * 2);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
});

void test("A6 payloads that still list the other agent and the agent itself never bring a dead entry back", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("a6");
  await turnEnded(ref, end("Runs.", { tasks: [sub("a"), sub("b", "bee")] }));
  await subagentEnded(ref, {
    agentId: "a",
    tasks: [sub("a"), sub("b", "bee")],
    wakes: [],
  });
  assert.equal(pendingStored(card, ref)?.agents, 1);
  assert.equal(pendingStored(card, ref)?.description, "bee");
  await subagentEnded(ref, {
    agentId: "b",
    tasks: [sub("a"), sub("b", "bee")],
    wakes: [],
  });
  assert.equal(pendingStored(card, ref), undefined);
  assert.equal(hookViewOf(ref).pending, false);
  assert.equal(hookViewOf(ref).checkArmed, false);
});

void test("A7 a duplicate subagent end changes nothing: same count, same since, no new row", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("a7");
  await turnEnded(ref, end("Runs.", { tasks: [sub("a"), sub("b", "bee")] }));
  await subagentEnded(ref, { agentId: "a", tasks: [sub("b")], wakes: [] });
  const first = pendingStored(card, ref);
  const rows = eventCount(ref.cardId);
  await subagentEnded(ref, { agentId: "a", tasks: [sub("b")], wakes: [] });
  assert.equal(pendingStored(card, ref)?.agents, 1);
  assert.deepEqual(pendingStored(card, ref), first);
  assert.equal(eventCount(ref.cardId), rows);
  assert.equal(hookViewOf(ref).checkArmed, false);
});

async function hostile(title: string) {
  wire(["idle"]);
  const made = await startedCard(title);
  await turnEnded(
    made.ref,
    end("Runs.", {
      tasks: [sub("a"), sub("b", "bee")],
      wakes: [{ id: "w1" }],
    }),
  );
  assert.equal(pendingStored(made.card, made.ref)?.agents, 2);
  assert.equal(pendingStored(made.card, made.ref)?.wakes, 1);
  return made;
}

void test("B1 a subagent end with no lists is a no-op", async () => {
  const { ref, card } = await hostile("b1");
  await subagentEnded(ref, {
    agentId: "a",
    tasks: undefined,
    wakes: undefined,
  });
  assert.equal(pendingStored(card, ref)?.agents, 2);
  assert.equal(pendingStored(card, ref)?.wakes, 1);
  assert.equal(hookViewOf(ref).checkArmed, false);
});

void test("B2 a subagent end with wakes but no tasks is a no-op as a whole", async () => {
  const { ref, card } = await hostile("b2");
  await subagentEnded(ref, { agentId: "a", tasks: undefined, wakes: [] });
  assert.equal(pendingStored(card, ref)?.agents, 2);
  assert.equal(pendingStored(card, ref)?.wakes, 1);
});

void test("B8 entries with no id are kept, because a subagent end cannot name them", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("b8");
  await turnEnded(
    ref,
    end("Runs.", {
      tasks: [{ type: "agent", description: "review" }],
      wakes: [{}],
    }),
  );
  assert.equal(pendingStored(card, ref)?.agents, 1);
  await subagentEnded(ref, {
    agentId: "zzz",
    tasks: [{ type: "agent" }],
    wakes: [{}],
  });
  assert.equal(pendingStored(card, ref)?.agents, 1);
  assert.equal(pendingStored(card, ref)?.wakes, 1);
  assert.equal(hookViewOf(ref).pending, true);
});

void test("B9 a subagent end that removes nothing keeps the facts sequence", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("b9");
  await turnEnded(ref, end("Runs.", { tasks: [sub("a")] }));
  const seq = factsSeq(ref);
  const before = pendingStored(card, ref);
  await subagentEnded(ref, { agentId: "zzz", tasks: [sub("a")], wakes: [] });
  assert.equal(factsSeq(ref), seq);
  assert.deepEqual(pendingStored(card, ref), before);
});

void test("D3 restart: after a restart the subagent end is skipped, and the next turn runs normally", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("d3");
  await turnEnded(ref, end("Runs.", { tasks: [sub("a")] }));
  const before = pendingStored(card, ref);
  assert.equal(before?.agents, 1);
  forgetCardStatus(ref.cardId, ref.sessionId);
  await subagentEnded(ref, { agentId: "a", tasks: [], wakes: [] });
  assert.deepEqual(pendingStored(card, ref), before);
  assert.equal(card().column, "in_progress");
  assert.equal(hookViewOf(ref).turn, "unknown");
  await turnStarted(ref, "again");
  await turnEnded(ref, end("Done here.", { tasks: [] }));
  assert.equal(pendingStored(card, ref), undefined);
  assert.equal(hookViewOf(ref).checkArmed, true);
});
