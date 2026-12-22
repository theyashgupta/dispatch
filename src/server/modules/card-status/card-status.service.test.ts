import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { PendingEntry } from "./index.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const {
  accountChangeRetried,
  dialogOpened,
  forgetCardStatus,
  paneMarkerSeen,
  paneOutputSeen,
  sessionActive,
  startCardStatus,
  subagentEnded,
  supervisorStopped,
  toolFinished,
  turnEnded,
  turnStarted,
} = await import("./index.js");
const { factsSeq, hookViewOf, sessionObserved } =
  await import("./card-status.service.js");
const { BACKGROUND_SHELL, CONTINUED_TURN } =
  await import("../../test-support/turn-end-events.js");

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });

const DELAY = 5_000;
const HOLD = 5 * 60_000;
const LEAD = "Turn ended with no known status";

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
const ASK = "DISPATCH_STATUS: NEEDS_INPUT - pick a name";
const DONE = "DISPATCH_STATUS: DONE - built it";

void test("a turn end with no word moves the card after the delay and one idle answer, with the last lines as reason", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("idle");
  await turnEnded(ref, end("I changed two files."));
  await pass(DELAY - 1);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
  await pass(1);
  assert.deepEqual(seen.ids, ["conv-1"]);
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, `${LEAD}: I changed two files.`);
});

void test("a waiting answer moves the card, each other answer keeps the column", async () => {
  const rows: [string | null | Error, string][] = [
    ["waiting", "needs_input"],
    ["busy", "in_progress"],
    ["new-word", "in_progress"],
    [null, "in_progress"],
    [new Error("no CLI"), "in_progress"],
  ];
  const warn = mock.method(console, "warn", () => undefined);
  try {
    for (const [i, [answer, column]] of rows.entries()) {
      const seen = wire([answer]);
      const { ref, card } = await startedCard(`answer-${i}`);
      await turnEnded(ref, end("Text."));
      await pass(DELAY);
      assert.equal(seen.reads, 1);
      assert.equal(card().column, column, String(answer));
      stopStatus?.();
    }
  } finally {
    warn.mock.restore();
  }
});

void test("a missing list, a missing conversation id and an unwired module start no check", async () => {
  const seen = wire(["idle"]);
  for (const [i, rest] of [
    { tasks: undefined },
    { wakes: undefined },
    { claudeSessionId: undefined },
  ].entries()) {
    const { ref, card } = await startedCard(`missing-${i}`);
    await turnEnded(ref, end("Text.", rest));
    await pass(DELAY);
    assert.equal(card().column, "in_progress");
  }
  assert.equal(seen.reads, 0);
  stopStatus?.();
  const { ref, card } = await startedCard("unwired");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(card().column, "in_progress");
});

void test("pending work keeps the card with no list read, also with one list missing, and takes it back from a dialog", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("pending");
  await dialogOpened(ref, "AskUserQuestion", "toolu_1");
  assert.equal(card().column, "needs_input");
  await turnEnded(
    ref,
    end("It runs.", { tasks: [{ id: "t" }], wakes: undefined }),
  );
  await pass(DELAY);
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end("Later.", { wakes: [{ id: "w" }] }));
  await pass(DELAY);
  assert.equal(card().column, "in_progress");
  assert.equal(seen.reads, 0);
});

void test("a status word applies at once over pending work and Dispatch work, with no list read", async () => {
  const seen = wire(["idle"], () => true);
  const { ref, card } = await startedCard("word");
  const marker = await turnEnded(ref, end(DONE, { tasks: [{ id: "t" }] }));
  assert.equal(marker?.kind, "DONE");
  assert.equal(card().column, "agent_done");
  assert.equal(card().lastMarker, "DONE built it");
  await pass(DELAY);
  assert.equal(seen.reads, 0);
});

void test("a main session event cancels the check before and during the list read", async () => {
  const { ref, card } = await startedCard("cancel");
  const seen = wire(["idle"]);
  await turnEnded(ref, end("Text."));
  sessionActive(ref.cardId, ref.sessionId);
  await pass(DELAY);
  assert.equal(seen.reads, 0);
  stopStatus?.();

  for (const cancel of [
    () => Promise.resolve(sessionActive(ref.cardId, ref.sessionId)),
    () => turnStarted(ref, "go on"),
    () => toolFinished(ref, { pause: false, failed: false }),
    () => Promise.resolve(forgetCardStatus(ref.cardId, ref.sessionId)),
  ]) {
    let answer: (entry: { status: string }) => void = () => undefined;
    stopStatus = startCardStatus({
      readSession: () => new Promise((resolve) => (answer = resolve)),
      dispatchWorks: () => false,
    });
    await turnEnded(ref, end("Text."));
    await pass(DELAY);
    await cancel();
    answer({ status: "idle" });
    await settle();
    assert.equal(card().column, "in_progress");
    stopStatus();
  }
});

void test("a prompt that arrives with the end of the turn before it leaves the card in progress", async () => {
  const { ref, card } = await startedCard("order");
  await Promise.all([turnEnded(ref, end(ASK)), turnStarted(ref, "Ada")]);
  assert.equal(card().column, "in_progress");
});

void test("planned Dispatch work holds the card, and the second look after 5 minutes no longer counts it", async () => {
  const seen = wire(["idle"], () => true);
  const { ref, card } = await startedCard("hold");
  await turnEnded(ref, end("The loop stopped."));
  await pass(DELAY);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "in_progress");
  await pass(HOLD - 1);
  assert.equal(card().column, "in_progress");
  await pass(1);
  assert.equal(seen.reads, 2);
  assert.equal(card().column, "needs_input");
  await pass(HOLD);
  assert.equal(seen.reads, 2);
});

void test("the continue prompt of the supervisor cancels the second look of a supervised loop", async () => {
  const seen = wire(["idle"], () => true);
  const { ref, card, notices } = await startedCard("hold-continue");
  await turnEnded(ref, end("The loop stopped."));
  await pass(DELAY);
  await pass(2 * 60_000);
  await turnStarted(ref, "The loop stopped without a marker.");
  await pass(HOLD);
  assert.equal(seen.reads, 1);
  assert.equal(card().column, "in_progress");
  assert.equal(notices(), 0);
});

void test("an equal status line of a new turn moves the card, of the same turn it is a duplicate", async () => {
  const { ref, card, notices } = await startedCard("same-line");
  await turnEnded(ref, end(ASK, { promptId: "p1" }));
  await turnEnded(ref, end(ASK, { promptId: "p1" }));
  assert.equal(notices(), 1);
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnEnded(ref, end(ASK, { promptId: "p1" }));
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end(ASK, { promptId: "p2" }));
  assert.equal(card().column, "needs_input");
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnEnded(ref, end(ASK));
  assert.equal(card().column, "needs_input");
});

void test("an equal line of the same prompt after a tool ran is not a duplicate, so the card does not stay in progress", async () => {
  const { ref, card } = await startedCard("same-line-continued");
  await turnEnded(ref, end(DONE, { promptId: "p1" }));
  await toolFinished(ref, { pause: false, failed: false });
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end(DONE, { promptId: "p1" }));
  assert.equal(card().column, "agent_done");
});

void test("tool output moves a waiting card only after a seen turn end", async () => {
  for (const failed of [false, true]) {
    const { ref, card } = await startedCard(`tool-${failed}`);
    await turnStarted(ref, "go");
    await store.moveCardManual(ref.cardId, "needs_input");
    await toolFinished(ref, { pause: false, failed });
    assert.equal(card().column, "needs_input", "no turn end seen");
    await turnEnded(ref, end(ASK));
    await toolFinished(ref, { pause: false, failed });
    assert.equal(card().column, "in_progress");
  }
});

void test("a successful account retry clears its own stop and notice", async () => {
  const { ref, card } = await startedCard("account-retry");
  const reason = "resume: Did not move to Team.";
  await supervisorStopped(ref, reason);
  assert.equal(card().column, "needs_input");
  assert.ok(card().notice);
  await accountChangeRetried(ref, reason);
  assert.equal(card().column, "in_progress");
  assert.equal(card().statusReason, undefined);
  assert.equal(card().notice, undefined);
});

void test("a delayed account retry leaves a newer dialog and notice alone", async () => {
  const { ref, card } = await startedCard("account-retry-dialog");
  const reason = "resume: Did not move to Team.";
  await supervisorStopped(ref, reason);
  await dialogOpened(ref, "AskUserQuestion", "question");
  const notice = card().notice;
  await accountChangeRetried(ref, reason);
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "waiting on AskUserQuestion");
  assert.deepEqual(card().notice, notice);
});

void test("a supervisor stop in a turn outlives the turn end, and a reply ends it", async () => {
  const seen = wire(["idle"]);
  const { ref, card, notices } = await startedCard("supervisor");
  await turnStarted(ref, "go");
  await supervisorStopped(ref, "budget spent");
  await toolFinished(ref, { pause: false, failed: false });
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "budget spent");
  assert.equal(notices(), 1);
  await turnStarted(ref, "go on");
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(card().statusReason, `${LEAD}: Text.`);
});

void test("a supervisor stop that the user dragged away does not block the next idle check", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("supervisor-drag");
  await supervisorStopped(ref, "budget spent");
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnEnded(ref, end("Text."));
  await pass(DELAY);
  assert.equal(card().statusReason, `${LEAD}: Text.`);
});

void test("an equal reason repeats the notice until the user replies, and the history keeps each row", async () => {
  wire(["idle"]);
  const { ref, card, notices } = await startedCard("notice");
  const idleTurn = async (prompt: string, text: string) => {
    await turnStarted(ref, prompt);
    await turnEnded(ref, end(text));
    await pass(DELAY);
    assert.equal(card().column, "needs_input");
    return card().notice?.repeat === true;
  };
  assert.equal(await idleTurn("go", "One."), false);
  assert.equal(await idleTurn("<task-notification>\nx", "Two."), true);
  assert.equal(await idleTurn("<task-notification>\nx", "Three."), true);
  assert.equal(notices(), 3);
  assert.equal(await idleTurn("go on", "Four."), false);
});

void test("an answered question is a reply, so the same question again notifies", async () => {
  const { ref, card } = await startedCard("notice-dialog");
  await dialogOpened(ref, "AskUserQuestion", "toolu_1");
  await toolFinished(ref, { pause: true, failed: false });
  assert.equal(card().column, "in_progress");
  await dialogOpened(ref, "AskUserQuestion", "toolu_3");
  assert.equal(card().notice?.repeat, undefined);
});

void test("a pane line that grows keeps its one notice, and refused pane output reports no move", async () => {
  const { ref, card } = await startedCard("pane");
  const seen = (reason: string) =>
    paneMarkerSeen(ref, {
      column: "needs_input",
      reason,
      key: `NEEDS_INPUT ${reason}`,
    });
  await seen("pick a");
  assert.equal(card().notice?.repeat, undefined);
  await seen("pick a name");
  assert.equal(card().statusReason, "pick a name");
  assert.equal(card().notice?.repeat, true);
  assert.equal(await paneOutputSeen(ref), true);
  assert.equal(card().column, "in_progress");
  assert.equal(await paneOutputSeen(ref), false);
});

void test("the captured turn that a Stop hook continues moves the card one time, with one notice", async () => {
  for (const supervised of [false, true]) {
    const seen = wire(["busy", "idle"], () => supervised);
    const { ref, card, notices } = await startedCard(`continued-${supervised}`);
    for (const [i, event] of CONTINUED_TURN.entries()) {
      assert.equal(card().column, "in_progress", `before event ${i}`);
      await applyHookEvent(ref.cardId, ref.sessionId, event);
      if (i === 1) await pass(DELAY);
    }
    assert.equal(seen.reads, 1);
    assert.equal(card().column, "in_progress");
    await pass(DELAY);
    assert.equal(seen.reads, 2);
    if (supervised) {
      assert.equal(card().column, "in_progress");
      await pass(HOLD);
    }
    assert.equal(card().column, "needs_input");
    assert.equal(card().statusReason, `${LEAD}: CONTINUED`);
    assert.equal(notices(), 1);
    stopStatus?.();
  }
});

void test("the captured background shell keeps the card until the turn that its end starts has ended", async () => {
  const seen = wire(["idle"]);
  const { ref, card, notices } = await startedCard("shell");
  for (const event of BACKGROUND_SHELL) {
    await applyHookEvent(ref.cardId, ref.sessionId, event);
    assert.equal(card().column, "in_progress");
    assert.equal(
      card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt !==
        undefined,
      event === BACKGROUND_SHELL.at(-1),
    );
    if (event === BACKGROUND_SHELL[2]) assertStoredShell(stored(card, ref));
    if (event !== BACKGROUND_SHELL.at(-1)) await pass(DELAY);
  }
  assert.equal(seen.reads, 0);
  await pass(DELAY);
  assert.equal(card().column, "needs_input");
  assert.equal(stored(card, ref), undefined);
  assert.equal(card().statusReason, `${LEAD}: The background shell finished.`);
  assert.equal(notices(), 1);
});

function assertStoredShell(work: ReturnType<typeof stored>) {
  assert.equal(work?.description, "Run the suite in background");
  assert.equal(work?.agents, 0);
  assert.equal(work?.wakes, 0);
}

void test("a non-active session records and clears its shell while the active session needs input", async (t) => {
  wire(["idle"]);
  const { ref, second, card } = await workingPair("sibling-shell");
  const repo = fakeBoardRepository({
    getCard: store.getCard.bind(store),
    markHookRouted: store.markHookRouted.bind(store),
    setClaudeSessionId: store.setClaudeSessionId.bind(store),
    setOutputChanged: store.setOutputChanged.bind(store),
    setPendingWork: store.setPendingWork.bind(store),
    setTurnStarted: store.setTurnStarted.bind(store),
    setTurnEnded: store.setTurnEnded.bind(store),
    applyMarker: store.applyMarker.bind(store),
    flipBack: store.flipBack.bind(store),
  });
  setBoardRepository(repo);
  t.after(() => setBoardRepository(store));
  const read = () => repo.getCard(ref.cardId);
  assert.equal(card().activeSessionId, second.sessionId);
  await turnEnded(second, end(ASK));
  await pass(DELAY);
  assert.equal(card().column, "needs_input");
  assert.equal(stored(read, ref), undefined);

  for (const event of BACKGROUND_SHELL.slice(2)) {
    await applyHookEvent(ref.cardId, ref.sessionId, event);
    assert.equal(card().column, "needs_input");
    assert.equal(
      card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt !==
        undefined,
      event === BACKGROUND_SHELL.at(-1),
    );
    if (event === BACKGROUND_SHELL[2]) assertStoredShell(stored(read, ref));
    else assert.equal(stored(read, ref), undefined);
    assert.equal(stored(read, second), undefined);
    await pass(DELAY);
    assert.equal(card().column, "needs_input");
  }
});

void test("the card stays in progress after the active session reports DONE until the other session's shell wake turn ends", async (t) => {
  wire(["idle"]);
  const { ref, second, card } = await workingPair("shell-before-done");
  const repo = fakeBoardRepository({
    getCard: store.getCard.bind(store),
    markHookRouted: store.markHookRouted.bind(store),
    setClaudeSessionId: store.setClaudeSessionId.bind(store),
    setOutputChanged: store.setOutputChanged.bind(store),
    setPendingWork: store.setPendingWork.bind(store),
    setTurnStarted: store.setTurnStarted.bind(store),
    setTurnEnded: store.setTurnEnded.bind(store),
    applyMarker: store.applyMarker.bind(store),
    flipBack: store.flipBack.bind(store),
  });
  setBoardRepository(repo);
  t.after(() => setBoardRepository(store));
  const read = () => repo.getCard(ref.cardId);
  assert.equal(card().activeSessionId, second.sessionId);

  for (const event of BACKGROUND_SHELL.slice(0, 3)) {
    await applyHookEvent(ref.cardId, ref.sessionId, event);
  }
  assert.equal(card().column, "in_progress");
  assertStoredShell(stored(read, ref));

  await turnEnded(second, end(DONE));
  assert.equal(card().column, "in_progress");
  assertStoredShell(stored(read, ref));
  await pass(DELAY);
  await pass(DELAY);
  assert.equal(card().column, "in_progress");

  const [wake, wakeStop] = BACKGROUND_SHELL.slice(3);
  await applyHookEvent(ref.cardId, ref.sessionId, wake);
  assert.equal(card().column, "in_progress");
  await applyHookEvent(ref.cardId, ref.sessionId, {
    ...wakeStop,
    last_assistant_message: DONE,
  });
  assert.equal(card().column, "agent_done");
  assert.equal(stored(read, ref), undefined);
});

void test("a stream session records a shell on Stop and clears it on the wake turn", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("stream-shell");
  await store.setSessionRuntime(ref.cardId, ref.sessionId, "stream");
  for (const event of BACKGROUND_SHELL) {
    const stop = event.hook_event_name === "Stop";
    await applyHookEvent(
      ref.cardId,
      ref.sessionId,
      stop ? { ...event, last_assistant_message: DONE } : event,
    );
    if (stop) assert.equal(card().column, "agent_done");
    if (event === BACKGROUND_SHELL[2]) assertStoredShell(stored(card, ref));
    else assert.equal(stored(card, ref), undefined);
    await pass(DELAY);
  }
});

void test("DONE, then a finished background shell whose turn ends with plain text, gives Needs Input with one notice", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("done-shell");
  await turnEnded(ref, end(DONE, { tasks: [{ id: "t" }] }));
  assert.equal(card().column, "agent_done");
  await turnStarted(ref, "<task-notification>\nx");
  assert.equal(card().column, "in_progress");
  await turnEnded(ref, end("The shell finished."));
  await pass(DELAY);
  assert.equal(card().column, "needs_input");
  assert.equal(card().notice?.repeat, undefined);
  assert.equal(
    store
      .listEvents(DEFAULT_BOARD_KEY, ref.cardId, 50)
      .filter((e) => e.type === "status_needs_input").length,
    1,
  );
});

void test("a prompt that the user queued during a dialog keeps the card in Needs Input until the tool ends", async () => {
  const { ref, card } = await startedCard("queued-prompt");
  await dialogOpened(ref, "AskUserQuestion", "toolu_1");
  assert.equal(card().column, "needs_input");
  await turnStarted(ref, "also do this");
  assert.equal(card().column, "needs_input");
  await toolFinished(ref, { pause: true, failed: false });
  assert.equal(card().column, "in_progress");
});

void test("a failed pause tool clears the notice, so the next dialog of it notifies", async () => {
  const { ref, card } = await startedCard("failed-pause");
  await dialogOpened(ref, "AskUserQuestion", "toolu_1");
  await toolFinished(ref, { pause: true, failed: true });
  await dialogOpened(ref, "AskUserQuestion", "toolu_2");
  assert.equal(card().notice?.repeat, undefined);
});

void test("a pane line cancels the pending idle check, so the check makes no second move", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("pane-cancel");
  await turnEnded(ref, end("Text."));
  await paneMarkerSeen(ref, {
    column: "needs_input",
    reason: "pick a name",
    key: "NEEDS_INPUT pick a name",
  });
  await pass(DELAY);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "needs_input");
});

const observe = (
  ref: { cardId: string; sessionId: string },
  state: "busy" | "idle" | "dialog" | "stopped",
  seq = factsSeq(ref),
) =>
  sessionObserved(
    ref,
    {
      state,
      reason: state === "stopped" ? "Claude is not running" : "invented reason",
    },
    seq,
  );

void test("a failed or missing list read clears the fired check, so a later verdict can move the card", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    wire([null]);
    const { ref, card } = await startedCard("stale-check");
    await turnEnded(ref, end("Text."));
    await pass(DELAY);
    assert.equal(card().column, "in_progress");
    assert.equal(await observe(ref, "idle"), true);
    assert.equal(card().column, "needs_input");
  } finally {
    warn.mock.restore();
  }
});

void test("a verdict moves a card only between In Progress and an attention column", async () => {
  wire(["idle"]);
  const quiet = { tasks: undefined, wakes: undefined };
  const moves = async (
    title: string,
    prepare: (ref: { cardId: string; sessionId: string }) => Promise<unknown>,
  ) => {
    const made = await startedCard(title);
    await prepare(made.ref);
    return made;
  };

  const idle = await moves("verdict-idle", (ref) =>
    turnEnded(ref, end("I changed two files.", quiet)),
  );
  assert.equal(await observe(idle.ref, "busy"), false);
  assert.equal(await observe(idle.ref, "idle", 999), false);
  assert.equal(await observe(idle.ref, "idle"), true);
  assert.equal(idle.card().column, "needs_input");
  assert.equal(idle.card().statusReason, `${LEAD}: I changed two files.`);
  assert.equal(await observe(idle.ref, "dialog"), false);
  assert.equal(await observe(idle.ref, "stopped"), false);
  assert.equal(await observe(idle.ref, "busy"), true);
  assert.equal(idle.card().column, "in_progress");
  assert.equal(
    store
      .listEvents(DEFAULT_BOARD_KEY, idle.ref.cardId, 50)
      .some(
        (e) => e.type === "move_auto" && e.reason === "watchdog: agent is busy",
      ),
    true,
  );

  const stopped = await moves("verdict-stopped", (ref) =>
    turnEnded(ref, end("Text.", { tasks: [{ id: "t" }], wakes: undefined })),
  );
  assert.equal(await observe(stopped.ref, "idle"), false);
  assert.equal(await observe(stopped.ref, "stopped"), true);
  assert.equal(stopped.card().column, "needs_input");
  assert.equal(stopped.card().statusReason, "Claude is not running");

  const dialog = await moves("verdict-dialog", (ref) => turnStarted(ref, "go"));
  assert.equal(await observe(dialog.ref, "dialog"), true);
  assert.equal(dialog.card().column, "needs_input");
  assert.equal(dialog.card().statusReason, "invented reason");

  const done = await moves("verdict-done", (ref) => turnEnded(ref, end(DONE)));
  assert.equal(done.card().column, "agent_done");
  for (const state of ["busy", "idle", "dialog", "stopped"] as const)
    assert.equal(await observe(done.ref, state), false, state);

  const asked = await moves("verdict-asked", (ref) => turnEnded(ref, end(ASK)));
  assert.equal(await observe(asked.ref, "busy"), false);
  assert.equal(asked.card().column, "needs_input");
});

void test("a verdict is dropped while the idle check runs or a dialog waits", async () => {
  wire(["idle"]);
  const armed = await startedCard("verdict-armed");
  await turnEnded(armed.ref, end("Text."));
  assert.equal(await observe(armed.ref, "idle"), false);
  stopStatus?.();

  stopStatus = startCardStatus({
    readSession: () => Promise.resolve(null),
    dispatchWorks: () => false,
    dialogWaits: () => true,
  });
  const waiting = await startedCard("verdict-dialog-waits");
  await turnEnded(waiting.ref, end("Text.", { tasks: undefined }));
  assert.equal(await observe(waiting.ref, "idle"), false);
  assert.equal(waiting.card().column, "in_progress");
});

void test("after a restart the stored pending work keeps the card, and without it an idle verdict moves it", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("restart-seed");
  await turnEnded(
    ref,
    end("Text.", { tasks: [{ id: "t", description: "run the suite" }] }),
  );
  forgetCardStatus(ref.cardId, ref.sessionId);
  assert.equal(await observe(ref, "idle"), false);
  assert.equal(card().column, "in_progress");
  await store.setPendingWork(ref.cardId, ref.sessionId, undefined);
  assert.equal(await observe(ref, "idle"), true);
  assert.equal(card().column, "needs_input");
});

void test("a listed idle drops the pending shells only: a shell moves the card, a wake or an agent keeps it", async () => {
  wire(["idle"]);
  const listedIdle = (ref: { cardId: string; sessionId: string }) =>
    sessionObserved(
      ref,
      { state: "idle", reason: "Session list: idle", listed: true },
      factsSeq(ref),
    );

  const wake = await startedCard("listed-idle-wake");
  await turnEnded(wake.ref, end("Text.", { tasks: [], wakes: [{ id: "w" }] }));
  assert.equal(await listedIdle(wake.ref), false);
  assert.equal(wake.card().column, "in_progress");

  const agent = await startedCard("listed-idle-agent");
  await turnEnded(
    agent.ref,
    end("Text.", { tasks: [{ id: "a", type: "agent" }] }),
  );
  assert.equal(await listedIdle(agent.ref), false);
  assert.equal(agent.card().column, "in_progress");

  const shell = await startedCard("listed-idle-shell");
  await turnEnded(
    shell.ref,
    end("Text.", { tasks: [{ id: "s", type: "shell" }] }),
  );
  assert.equal(await observe(shell.ref, "idle"), false);
  assert.equal(await listedIdle(shell.ref), true);
  assert.equal(shell.card().column, "needs_input");
  assert.equal(
    shell.card().sessions?.find((s) => s.id === shell.ref.sessionId)
      ?.pendingWork,
    undefined,
  );

  const mixed = await startedCard("listed-idle-mixed");
  await turnEnded(
    mixed.ref,
    end("Text.", {
      tasks: [
        { id: "s", type: "shell", description: "gone" },
        { id: "a", type: "agent", description: "kept" },
      ],
    }),
  );
  assert.equal(await listedIdle(mixed.ref), false);
  assert.equal(mixed.card().column, "in_progress");
});

void test("a Stop records the first background task and the count of wakes, and a new turn clears it", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("pending-record");
  const stored = () =>
    card().sessions?.find((s) => s.id === ref.sessionId)?.pendingWork;
  await turnEnded(
    ref,
    end("Text.", {
      tasks: [
        { id: "a", description: "x".repeat(200) },
        { id: "b", description: "second" },
      ],
      wakes: [{ id: "w" }],
    }),
  );
  assert.equal(stored()?.description, "x".repeat(120));
  assert.equal(stored()?.wakes, 1);
  assert.equal(typeof stored()?.since, "string");
  await turnEnded(ref, end("Text.", { tasks: undefined, wakes: undefined }));
  assert.ok(stored(), "an unknown list keeps the stored work");
  await turnEnded(ref, end("Text.", { tasks: [], wakes: [] }));
  assert.equal(stored(), undefined);
  await turnEnded(ref, end("Text.", { tasks: [{ id: "a" }] }));
  assert.ok(stored());
  await turnStarted(ref, "go on");
  assert.equal(stored(), undefined);
});

void test("a verdict read before a forget is dropped after the entry is recreated", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("forget-seq");
  const quiet = { tasks: undefined, wakes: undefined };
  await turnEnded(ref, end("Text.", quiet));
  const old = factsSeq(ref);
  forgetCardStatus(ref.cardId, ref.sessionId);
  await turnEnded(ref, end("Text.", quiet));
  assert.equal(await observe(ref, "idle", old), false);
  assert.equal(card().column, "in_progress");
  assert.equal(await observe(ref, "idle"), true);
});

void test("a verdict of a session that is not the active one of its card is dropped", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("not-active");
  const reserved = await store.reserveNewSession(ref.cardId, card().identifier);
  await store.completeStart(ref.cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-not-active-2",
    tmuxSession: "dsp-not-active-2",
    branch: "not-active-2",
  });
  assert.notEqual(card().activeSessionId, ref.sessionId);
  assert.equal(await observe(ref, "stopped"), false);
  assert.equal(card().column, "in_progress");
});

const agent = (id: string, description = id): PendingEntry => ({
  id,
  type: "agent",
  description,
});
const stored = (
  card: () => ReturnType<typeof store.getCard>,
  ref: { sessionId: string },
) => card()?.sessions?.find((s) => s.id === ref.sessionId)?.pendingWork;

void test("a subagent end during a running turn changes nothing", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("sub-running");
  await turnStarted(ref, "go");
  await subagentEnded(ref, {
    agentId: "a",
    tasks: [agent("b")],
    wakes: [],
  });
  await pass(DELAY);
  assert.equal(card().column, "in_progress");
  assert.equal(stored(card, ref), undefined);
  assert.equal(hookViewOf(ref).pending, false);
  assert.equal(seen.reads, 0);
});

void test("a subagent end removes its own entry, and never moves the card or arms the idle check", async () => {
  const seen = wire(["idle"]);
  const { ref, card } = await startedCard("sub-own");
  await turnEnded(ref, end("It runs.", { tasks: [agent("a")] }));
  assert.equal(stored(card, ref)?.agents, 1);
  await subagentEnded(ref, { agentId: "a", tasks: [], wakes: [] });
  assert.equal(stored(card, ref), undefined);
  assert.equal(hookViewOf(ref).pending, false);
  assert.equal(hookViewOf(ref).checkArmed, false);
  await pass(DELAY * 2);
  assert.equal(seen.reads, 0);
  assert.equal(card().column, "in_progress");
});

void test("a subagent end keeps the other entries, and the card line names the next", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("sub-others");
  await turnEnded(
    ref,
    end("It runs.", { tasks: [agent("a", "first"), agent("b", "second")] }),
  );
  await subagentEnded(ref, {
    agentId: "a",
    tasks: [agent("b", "second")],
    wakes: [],
  });
  assert.equal(stored(card, ref)?.description, "second");
  assert.equal(stored(card, ref)?.agents, 1);
});

void test("a subagent end with no entry of its own keeps the pending work", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("sub-internal");
  await turnEnded(ref, end("It runs.", { tasks: [agent("b", "second")] }));
  await subagentEnded(ref, {
    agentId: "internal",
    tasks: [agent("b", "second")],
    wakes: [],
  });
  assert.equal(stored(card, ref)?.description, "second");
  assert.equal(stored(card, ref)?.agents, 1);
});

void test("a subagent end with no list keeps the pending work", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("sub-nolist");
  await turnEnded(ref, end("It runs.", { tasks: [agent("a", "first")] }));
  await subagentEnded(ref, { agentId: "a", tasks: undefined, wakes: [] });
  assert.equal(stored(card, ref)?.description, "first");
  assert.equal(hookViewOf(ref).pending, true);
});

void test("a second subagent end that still lists the first agent does not bring it back", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("sub-shrink");
  await turnEnded(
    ref,
    end("It runs.", { tasks: [agent("a", "first"), agent("b", "second")] }),
  );
  await subagentEnded(ref, {
    agentId: "a",
    tasks: [agent("b", "second")],
    wakes: [],
  });
  await subagentEnded(ref, {
    agentId: "b",
    tasks: [agent("a", "first"), agent("b", "second")],
    wakes: [],
  });
  assert.equal(stored(card, ref), undefined);
  assert.equal(hookViewOf(ref).pending, false);
});

void test("a subagent end keeps only the wakes that the payload still lists", async () => {
  wire(["idle"]);
  const { ref, card } = await startedCard("sub-wakes");
  await turnEnded(
    ref,
    end("It runs.", {
      tasks: [agent("a"), agent("b")],
      wakes: [{ id: "w1" }, { id: "w2" }],
    }),
  );
  await subagentEnded(ref, {
    agentId: "a",
    tasks: [agent("b")],
    wakes: [{ id: "w2" }, { id: "w3" }],
  });
  assert.equal(stored(card, ref)?.wakes, 1);
  await subagentEnded(ref, {
    agentId: "x",
    tasks: [agent("b")],
    wakes: undefined,
  });
  assert.equal(stored(card, ref)?.wakes, 1);
});

async function workingPair(title: string) {
  const first = await startedCard(title);
  const cardId = first.ref.cardId;
  const reserved = await store.reserveNewSession(
    cardId,
    first.card().identifier,
  );
  assert.ok(reserved);
  const second = { cardId, sessionId: reserved.sessionId };
  await store.completeStart(cardId, second.sessionId, {
    workspacePath: "/tmp/" + title,
    branch: title,
    tmuxSession: "dsp-second-" + title,
  });
  await turnStarted(first.ref, "go");
  await turnStarted(second, "go");
  return { ...first, second };
}

for (const source of ["hook", "idle", "watchdog"]) {
  void test(
    source + " leaves a working sibling in progress until it finishes",
    async () => {
      wire(["idle"]);
      const { ref, second, card, notices } = await workingPair(
        "pair-" + source,
      );
      const before = notices();
      if (source === "watchdog") await observe(second, "idle");
      else {
        await turnEnded(second, end(source === "hook" ? DONE : "finished"));
        await pass(DELAY);
      }
      assert.equal(card().column, "in_progress");
      assert.equal(notices(), before);
      await turnEnded(ref, end(DONE));
      assert.equal(card().column, "agent_done");
    },
  );
}
for (const source of ["word", "dialog", "watchdog"]) {
  void test(
    source +
      " requests input even while a sibling works and survives its completion",
    async () => {
      const { ref, second, card } = await workingPair("ask-" + source);
      if (source === "word") await turnEnded(second, end(ASK));
      else if (source === "dialog") await dialogOpened(second, "Read", "key");
      else await observe(second, "dialog");
      assert.equal(card().column, "needs_input");
      const reason = card().statusReason;
      await turnEnded(ref, end(DONE));
      assert.equal(card().column, "needs_input");
      assert.equal(card().statusReason, reason);
    },
  );
}

void test("settling waits for starts and working sessions and records one move after reset of the facts", async () => {
  const owner = await import("./index.js");
  const { ref, second, card, notices } = await workingPair("settle");
  forgetCardStatus(second.cardId, second.sessionId);
  await owner.settleCard(ref.cardId, "idle");
  assert.equal(card().column, "in_progress");
  forgetCardStatus(ref.cardId, ref.sessionId);
  store.beginStart(ref.cardId);
  try {
    await owner.settleCard(ref.cardId, "idle");
  } finally {
    store.endStart(ref.cardId);
  }
  assert.equal(card().column, "in_progress");
  const before = notices();
  await owner.settleCard(ref.cardId, "idle");
  await owner.settleCard(ref.cardId, "idle");
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, "idle");
  assert.equal(notices(), before + 1);
});

void test("reset forgets every session of the card", async () => {
  const owner = await import("./index.js");
  const { ref, second, card } = await workingPair("reset-facts");
  await owner.resetCardStatus(ref.cardId);
  assert.equal(card().column, "inbox");
  for (const session of [ref, second])
    assert.equal(hookViewOf(session).turn, "unknown");
});

void test("a busy watchdog reading after restart counts as work even without hook facts", async () => {
  const { ref, card } = await startedCard("busy-restart");
  await store.moveCardManual(ref.cardId, "needs_input");
  assert.equal(await observe(ref, "busy"), true);
  assert.equal(card().column, "in_progress");
});

void test("a stored working stream or pending work holds the card until the session is lost", async () => {
  const { settleCard } = await import("./index.js");
  const { id: cardId } = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "stored-work",
    "",
  );
  await store.completeStart(cardId, undefined, {
    workspacePath: "/tmp/ws-stored-work",
    branch: "stored-work",
  });
  const card = () => store.getCard(cardId)!;
  const ref = { cardId, sessionId: card().activeSessionId! };
  await store.setSessionRuntime(cardId, ref.sessionId, "stream");
  await store.setSessionStateIfSession(cardId, ref.sessionId, "working");
  await settleCard(ref.cardId, "idle");
  assert.equal(card().column, "in_progress");
  await store.setSessionStateIfSession(cardId, ref.sessionId, "idle");
  await store.setPendingWork(ref.cardId, ref.sessionId, {
    description: "build",
    since: new Date().toISOString(),
    agents: 1,
    wakes: 0,
  });
  await settleCard(ref.cardId, "idle");
  assert.equal(card().column, "in_progress");
  await store.setSessionStateIfSession(cardId, ref.sessionId, "lost");
  await settleCard(ref.cardId, "idle");
  assert.equal(card().column, "needs_input");
});

void test("a busy watchdog reading keeps a sibling completion from moving a card already in progress", async () => {
  const { ref, second, card } = await workingPair("busy-sibling");
  forgetCardStatus(second.cardId, second.sessionId);
  assert.equal(await observe(second, "busy"), false);
  await turnEnded(ref, end(DONE));
  assert.equal(card().column, "in_progress");
  assert.equal(await observe(second, "idle"), true);
  assert.equal(card().column, "needs_input");
});

void test("a busy reading after restart does not hide a stored agent on the next idle reading", async () => {
  const { ref, card } = await startedCard("busy-stored");
  await turnEnded(ref, end("building", { tasks: [agent("builder")] }));
  forgetCardStatus(ref.cardId, ref.sessionId);
  await observe(ref, "busy");
  await observe(ref, "idle");
  assert.equal(card().column, "in_progress");
  await store.setPendingWork(ref.cardId, ref.sessionId, undefined);
  assert.equal(await observe(ref, "idle"), true);
  assert.equal(card().column, "needs_input");
});

for (const source of ["hook", "pane", "watchdog"]) {
  void test(
    "a user pause blocks a return to work from the " + source,
    async () => {
      const { ref, card } = await startedCard("paused-" + source);
      await store.moveCardManual(ref.cardId, "needs_input");
      await store.markCardPaused(ref.cardId, ref.sessionId, {
        by: "user",
        at: new Date().toISOString(),
        sessionId: ref.sessionId,
        pids: [1],
      });
      if (source === "hook") await turnStarted(ref, "go");
      else if (source === "pane") await paneOutputSeen(ref);
      else await observe(ref, "busy");
      assert.equal(card().column, "needs_input");
    },
  );
}

for (const source of ["word", "dialog"]) {
  void test(
    "the last turn restores a sibling's " + source + " reason",
    async () => {
      const { ref, second, card } = await workingPair("restore-" + source);
      if (source === "word") await turnEnded(ref, end(ASK));
      else await dialogOpened(ref, "Read", "key");
      const reason = card().statusReason;
      assert.ok(reason);
      await store.moveCardManual(ref.cardId, "in_progress");
      if (source === "word") await turnEnded(second, end(DONE));
      else await observe(second, "idle");
      assert.equal(card().column, "needs_input");
      assert.equal(card().statusReason, reason);
    },
  );
}

void test("an answered sibling request no longer prevents Agent Done", async () => {
  const { ref, second, card } = await workingPair("answered");
  await turnEnded(ref, end(ASK));
  await store.moveCardManual(ref.cardId, "in_progress");
  await turnStarted(ref, "answer");
  await turnEnded(ref, end(DONE));
  await turnEnded(second, end(DONE));
  assert.equal(card().column, "agent_done");
});

void test("a stopped watchdog verdict removes stored pending work", async () => {
  const { ref, card } = await startedCard("stopped-work");
  await turnEnded(ref, end("It runs.", { tasks: [agent("builder")] }));
  assert.equal(stored(card, ref)?.agents, 1);
  await observe(ref, "stopped");
  assert.equal(stored(card, ref), undefined);
});

for (const active of ["stream", "terminal"]) {
  void test(
    "a stale working terminal cannot hold DONE from the active " + active,
    async () => {
      const { ref, second, card } = await workingPair(
        "stale-terminal-" + active,
      );
      if (active === "stream") {
        await store.setSessionRuntime(
          second.cardId,
          second.sessionId,
          "stream",
        );
        await store.detachSessionTerminal(second.cardId, second.sessionId);
      }
      assert.equal(card().activeSessionId, second.sessionId);
      assert.ok(
        await store.setSessionStateIfSession(
          ref.cardId,
          ref.sessionId,
          "working",
        ),
      );
      await turnEnded(ref, end(DONE));
      assert.equal(card().column, "in_progress");
      assert.equal(
        card().sessions?.find((s) => s.id === ref.sessionId)?.state,
        "working",
      );
      await turnEnded(second, end(DONE));
      assert.equal(card().column, "agent_done");
    },
  );
}

void test("a pending Stop clears a previous end", async () => {
  const { ref, card } = await startedCard("pending-after-end");
  const endedAt = () =>
    card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt;
  await turnEnded(ref, end("Ready."));
  assert.ok(endedAt());
  await turnEnded(
    ref,
    end("Running.", { tasks: [{ id: "job", type: "shell" }] }),
  );
  assert.equal(endedAt(), undefined);
});

for (const previous of ["Stop", "StopFailure", "restart", "Escape"]) {
  for (const tool of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) {
    void test(`a main ${tool} without a prompt clears the end after ${previous}`, async () => {
      const { ref, card } = await startedCard(`wake-${previous}-${tool}`);
      const endedAt = () =>
        card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt;
      const send = (body: Record<string, unknown>) =>
        applyHookEvent(ref.cardId, ref.sessionId, body);
      await send({ hook_event_name: "UserPromptSubmit", prompt: "Check" });
      if (previous === "Escape") {
        const { recordTurnStopped } =
          await import("../../services/orchestration/session-turn.js");
        await recordTurnStopped(ref.cardId, ref.sessionId);
      } else
        await send({
          hook_event_name: previous === "StopFailure" ? "StopFailure" : "Stop",
          last_assistant_message: "Ready.",
        });
      if (previous === "restart") forgetCardStatus(ref.cardId, ref.sessionId);
      assert.ok(endedAt());
      const frame = { hook_event_name: tool, tool_name: "Bash" };
      await send({ ...frame, agent_id: "child" });
      assert.ok(endedAt());
      await send(frame);
      assert.equal(endedAt(), undefined);
    });
  }
}

void test("a prompt during a dialog clears the end and keeps the dialog open", async () => {
  const { ref, card } = await startedCard("dialog-end");
  const send = (body: Record<string, unknown>) =>
    applyHookEvent(ref.cardId, ref.sessionId, body);
  const endedAt = () =>
    card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt;
  await send({
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "ask",
  });
  await send({ hook_event_name: "StopFailure", error: "api_error" });
  assert.ok(endedAt());
  await send({
    hook_event_name: "UserPromptSubmit",
    prompt: "Also check this.",
  });
  assert.equal(endedAt(), undefined);
  assert.equal(card().column, "needs_input");
});

void test("a prompt clears a Stop write still in the store queue", async () => {
  const { ref, card } = await startedCard("queued-stop");
  const earlier = store.clearNotice(ref.cardId);
  const stop = store.setTurnEnded(
    ref.cardId,
    ref.sessionId,
    new Date().toISOString(),
  );
  const prompt = turnStarted(ref, "Continue");
  await Promise.all([earlier, stop, prompt]);
  assert.equal(
    card().sessions?.find((s) => s.id === ref.sessionId)?.turnEndedAt,
    undefined,
  );
});

void test("each wake starts its own turn even when the last Stop left pending work", async () => {
  const { ref, card } = await startedCard("wake-chain");
  const current = () => card().sessions?.find((s) => s.id === ref.sessionId);
  for (const tasks of [[{ type: "shell" }], []]) {
    await turnStarted(ref, "<task-notification>finished");
    const start = current()?.turnStartedAt;
    assert.ok(start);
    assert.equal(new Date(start).toISOString(), start);
    assert.equal(current()?.turnEndedAt, undefined);
    await turnEnded(ref, end("Ready", { tasks }));
    assert.equal(current()?.turnStartedAt, undefined);
    assert.equal(Boolean(current()?.turnEndedAt), tasks.length === 0);
  }
  await dialogOpened(ref, "AskUserQuestion", "question");
  await turnStarted(ref, "queued");
  assert.equal(current()?.turnStartedAt, undefined);
});
