import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { PendingEntry } from "./index.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const {
  dialogOpened,
  forgetCardStatus,
  paneMarkerSeen,
  paneOutputSeen,
  sessionActive,
  startCardStatus,
  supervisorStopped,
  toolFinished,
  turnEnded,
  turnStarted,
} = await import("./index.js");
const { BACKGROUND_SHELL, CONTINUED_TURN } =
  await import("../../test-support/turn-end-events.js");

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
mock.timers.enable({ apis: ["setTimeout"] });

const DELAY = 5_000;
const HOLD = 5 * 60_000;
const LEAD = "Turn ended with no known status";

let stopStatus: (() => void) | undefined;
afterEach(() => stopStatus?.());

/** Wire the idle check to a scripted session list, and count its reads. */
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
    if (event !== BACKGROUND_SHELL.at(-1)) await pass(DELAY);
  }
  assert.equal(seen.reads, 0);
  await pass(DELAY);
  assert.equal(card().column, "needs_input");
  assert.equal(card().statusReason, `${LEAD}: The background shell finished.`);
  assert.equal(notices(), 1);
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
