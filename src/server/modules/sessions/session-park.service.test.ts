import { accountDialogs } from "../../test-support/account-dialogs.js";
import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { idleAfterClear } from "../../test-support/idle-after-clear.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { Card, Session } from "../../../shared/types.js";

const env = isolateEnv();
const { boardRepository, setBoardRepository } =
  await import("../../store/board-repository.js");
const { parkSession, parkTools } = await import("./session-park.service.js");
const { recordTurnEvent } =
  await import("../../services/orchestration/session-turn.js");
const { withCardBusy } =
  await import("../../services/orchestration/session-input.js");
const { floorExiting } =
  await import("../../services/orchestration/floor-release.js");
const { PARK_REFUSALS } = await import("../../../shared/session-park.js");
const { turnStarted, turnEnded, forgetCardStatus } =
  await import("../card-status/index.js");
after(() => env.cleanup());

function jobTable() {
  return {
    children: new Map([
      [20, [21]],
      [21, [22]],
    ]),
    foreground: new Map([[20, 21]]),
    starts: new Map([
      [21, "a"],
      [22, "b"],
    ]),
  };
}

let session: Session;
let card: Card;
let pane: string;
let starting: boolean;
let keys: string[];
let ended: number[];
let events: Record<string, unknown>[];
function setupPark(claudeSessionId?: string) {
  session = {
    id: "s",
    tmuxSession: "term",
    state: "idle",
    claudeSessionId,
  } as Session;
  card = {
    id: "c",
    sessions: [session],
    activeSessionId: "s",
    claudeSessionId,
    tmuxSession: session.tmuxSession,
  } as Card;
}

beforeEach(() => {
  setupPark("conversation");
  starting = false;
  pane = "? for shortcuts";
  keys = [];
  ended = [];
  events = [];
  recordTurnEvent("c", "s", "Stop", undefined);
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => card,
      flipBack: () => Promise.resolve(true),
      setTurnStarted: () => Promise.resolve(),
      setTurnEnded: () => Promise.resolve(),
      setSessionLaunchModel: (_, __, value) => {
        session.launchModel = value;
        return Promise.resolve(true);
      },
      switchActiveSession: (_, id) => {
        const other = { ...session, id, state: "idle" as const };
        card = { ...card, activeSessionId: id, sessions: [session, other] };
        return Promise.resolve();
      },
      isStarting: () => starting,
      setSessionStateIfSession: (_, id, state, reason) => {
        assert.equal(id, session.id);
        session.state = state;
        session.stateReason = reason;
        return Promise.resolve(true);
      },
      appendOrchestrationEvent: (event) => {
        events.push(event.data);
        return { ...event, id: 1 };
      },
    }),
  );
  Object.assign(parkTools, {
    sessionEnvHas: () => Promise.resolve(true),
    paneAtPrompt: () => Promise.resolve(false),
    capturePane: () => Promise.resolve(pane),
    panePidsBySession: () => Promise.resolve(new Map([["term", [20]]])),
    readProcessSnapshot: () => Promise.resolve(jobTable()),
    sendLiteral: (_: string, line: string) => {
      assert.equal(session.state, "released");
      assert.ok(floorExiting("s"));
      keys.push(line);
      return Promise.resolve();
    },
    sendKeys: (_: string, sent: string[]) =>
      Promise.resolve(keys.push(...sent)),
    awaitShellPrompt: () => Promise.resolve(),
    terminatePids: (pids: number[]) => {
      ended = pids;
      return Promise.resolve();
    },
    readElapsed: () => Promise.resolve(new Map()),
  });
});

async function refused(reason: keyof typeof PARK_REFUSALS, detail?: string) {
  await assert.rejects(parkSession(card.id), {
    status: 409,
    code: "park-refused",
    details: { reason, text: PARK_REFUSALS[reason], ...(detail && { detail }) },
  });
}

void test("park twice exits once and checks descendants without touching the shell", async () => {
  const first = parkSession("c");
  await refused("busy");
  await first;
  await refused("already-parked");
  assert.deepEqual(keys, ["/exit", "Enter"]);
  assert.deepEqual(ended, [21, 22]);
  assert.equal(session.state, "released");
  assert.deepEqual(events, [{ action: "park", result: "released" }]);
  assert.equal(floorExiting("s"), false);
});

void test("park an idle session while the status line shows warming up after /clear", async () => {
  pane = idleAfterClear;
  await assert.doesNotReject(parkSession("c"));
  assert.equal(session.state, "released");
  assert.deepEqual(keys, ["/exit", "Enter"]);
});

void test("an interrupt hint or a failed pane capture prevents park", async () => {
  pane = `${idleAfterClear}\n  esc to interrupt`;
  await refused("turn-running");
  parkTools.capturePane = () => Promise.reject(new Error("capture failed"));
  await refused("busy");
  assert.deepEqual(keys, []);
  assert.equal(session.state, "idle");
});

void test("a turn starting during the process snapshot prevents exit", async () => {
  parkTools.readProcessSnapshot = () => {
    recordTurnEvent("c", "s", "UserPromptSubmit", undefined);
    return Promise.resolve(jobTable());
  };
  await refused("turn-running");
  assert.deepEqual(keys, []);
  assert.equal(session.state, "idle");
});

void test("a blocked exit dismisses the menu and restores the earlier state", async () => {
  session.state = "needs_input";
  parkTools.awaitShellPrompt = () => {
    pane = "Background work is running";
    return Promise.reject(new Error("timeout"));
  };
  await refused("exit-failed");
  assert.deepEqual(keys, ["/exit", "Enter", "Escape"]);
  assert.equal(session.state, "needs_input");
  assert.deepEqual(ended, []);
});

void test("refuse input in flight, startup, stream, missing conversation and pending work", async () => {
  await withCardBusy("c", () => refused("busy"));
  starting = true;
  await refused("starting");
  starting = false;
  session.runtime = "stream";
  await refused("not-terminal");
  delete session.runtime;
  setupPark();
  await refused("no-conversation");
  setupPark("conversation");
  session.pendingWork = { description: "job", since: "", wakes: 0, agents: 1 };
  await refused("background-task", "pendingWork agents=1 wakes=0 job");

  assert.deepEqual(keys, []);
});

void test("park identifies background work and the exit menu in the pane", async () => {
  pane = "✻ Waiting for 2 background agents";
  await refused("background-task", "background");
  pane = "Background work is running";
  await refused("background-task", "exitMenu");
  assert.deepEqual(keys, []);
});

void test("stored work takes precedence over a pending hook", async (t) => {
  const ref = { cardId: card.id, sessionId: session.id };
  t.after(() => forgetCardStatus(ref.cardId, ref.sessionId));
  await turnEnded(ref, {
    text: "",
    promptId: undefined,
    claudeSessionId: undefined,
    tasks: [],
    wakes: [{}],
  });
  await refused("background-task", "hookPending");
  session.pendingWork = {
    description: "build",
    since: "",
    agents: 2,
    wakes: 1,
  };
  await refused("background-task", "pendingWork agents=2 wakes=1 build");
  assert.deepEqual(keys, []);
});

void test("park logs the full id and keeps the shell label in the response", async (t) => {
  card.id = "12345678-private";
  session.pendingWork = {
    description: "run checks",
    since: "",
    agents: 0,
    wakes: 0,
  };
  const warn = t.mock.method(console, "warn", () => undefined);
  await refused("background-task", "pendingWork shell wakes=0 run checks");
  session.pendingWork.wakes = 1;
  await refused("background-task", "pendingWork shell wakes=1 run checks");
  assert.ok(
    warn.mock.calls.some(
      ({ arguments: args }) =>
        args.length === 1 && args[0] === `[park] ${card.id} background-task`,
    ),
  );
  assert.deepEqual(keys, []);
});

void test("a draft, tool, busy turn or legacy terminal gets no keys", async () => {
  pane = "❯ draft\n\n? for shortcuts";
  await refused("draft");
  pane = "⎿ Running…\n? for shortcuts";
  await refused("tool-running");
  pane = "esc to interrupt";
  await refused("turn-running");
  parkTools.sessionEnvHas = () => Promise.resolve(false);
  await refused("legacy");
  assert.deepEqual(keys, []);
});

void test("a held permission blocks park before the dialog appears", async (t) => {
  const { holdTestPermission } =
    await import("../../test-support/held-question.js");
  await holdTestPermission(t, card.id, session.id);
  await refused("permission-open");
  assert.deepEqual(keys, []);
});

void test("permission requests and question menus block park", async () => {
  pane = "Do you want to proceed?\n❯ 1. Yes\n  2. No";
  await refused("permission-open");
  pane = "Choose a color\n❯ 1. Red\n  2. Blue\nEsc to cancel";
  await refused("question-open");
  assert.deepEqual(keys, []);
});

void test("a turn that starts after the state write restores idle without typing", async () => {
  parkTools.capturePane = () => {
    if (session.state === "released")
      recordTurnEvent("c", "s", "UserPromptSubmit", undefined);
    return Promise.resolve(pane);
  };
  await refused("turn-running");
  assert.equal(session.state, "idle");
  assert.deepEqual(keys, []);
});

void test("a changed active session during the final capture gets no keys", async () => {
  parkTools.capturePane = async () => {
    if (session.state === "released")
      await boardRepository.switchActiveSession(card.id, "other");
    return pane;
  };
  await refused("busy");
  assert.deepEqual(keys, []);
  assert.equal(session.state, "idle");
});

void test("an exit timeout cannot overwrite a new state", async () => {
  parkTools.awaitShellPrompt = () => {
    session.state = "working";
    return Promise.reject(new Error("timeout"));
  };
  await refused("exit-failed");
  assert.equal(session.state, "working");
});

void test("do not guess which process to stop on a split terminal", async () => {
  parkTools.panePidsBySession = () =>
    Promise.resolve(new Map([["term", [20, 30]]]));
  await refused("split-terminal");
  assert.deepEqual(keys, []);
  assert.deepEqual(ended, []);
});

void test("a paused card or a missing process table gets no keys", async () => {
  card.paused = { at: "", by: "user", sessionId: "s", pids: [21] };
  await refused("paused");
  card.paused = null;
  parkTools.readProcessSnapshot = () => Promise.resolve(null);
  await refused("busy");
  assert.deepEqual(keys, []);
});

void test("a shell prompt after a timeout still requires process verification", async () => {
  let prompt = false;
  let verified = false;
  parkTools.paneAtPrompt = () => Promise.resolve(prompt);
  parkTools.awaitShellPrompt = () => {
    prompt = true;
    return Promise.reject(new Error("timeout"));
  };
  parkTools.readElapsed = (pids) => {
    assert.deepEqual(pids, [21, 22]);
    verified = true;
    return Promise.resolve(new Map());
  };
  await parkSession("c");
  assert.ok(verified);
  assert.equal(session.state, "released");
});

void test("a concurrent park at the state write stays busy until exit completes", async () => {
  parkTools.awaitShellPrompt = async () => {
    await refused("busy");
  };
  await parkSession("c");
  assert.deepEqual(keys, ["/exit", "Enter"]);
});

void test("an unverifiable cleanup reports failure and keeps the exited session parked", async () => {
  parkTools.readElapsed = () => Promise.resolve(null);
  await refused("exit-failed");
  assert.deepEqual(events, [{ action: "park", result: "exit-failed" }]);
  assert.equal(session.state, "released");
  assert.deepEqual(ended, [21, 22]);
});

void test("a process termination error records a failed park before refusal", async () => {
  parkTools.terminatePids = () =>
    Promise.reject(new Error("termination failed"));
  await refused("exit-failed");
  assert.deepEqual(events, [{ action: "park", result: "exit-failed" }]);
  assert.equal(session.state, "released");
});

void test("an idle card still In progress cannot park", async () => {
  card.column = "in_progress";
  await refused("in-progress");
  assert.deepEqual(keys, []);
});

void test("park excludes other shell jobs and a pid reused after exit", async () => {
  let reads = 0;
  parkTools.readProcessSnapshot = () =>
    Promise.resolve({
      children: new Map([
        [20, [21, 23]],
        [21, [22, 24]],
      ]),
      foreground: new Map([[20, 21]]),
      starts: new Map([
        [21, "a"],
        [22, reads++ ? "replacement" : "b"],
        [23, "c"],
        [24, "d"],
      ]),
    });
  await parkSession("c");
  assert.deepEqual(ended, [21, 24]);
});

void test("Park refuses a waiting account move before marking the session released", async () => {
  session.terminalMove = { accountId: "other", phase: "waiting" };
  let captures = 0;
  parkTools.capturePane = () => {
    captures++;
    return Promise.resolve(pane);
  };
  await refused("account-move");
  assert.equal(captures, 1);
  assert.deepEqual(keys, []);
  assert.equal(session.state, "idle");
});

void test("Park restores idle if a move starts at the second pane check", async () => {
  parkTools.capturePane = () => {
    if (session.state === "released")
      session.terminalMove = { accountId: "other", phase: "waiting" };
    return Promise.resolve(pane);
  };
  await refused("account-move");
  assert.deepEqual(keys, []);
  assert.equal(session.state, "idle");
});

for (const [name, dialog] of Object.entries(accountDialogs)) {
  void test(`Park refuses ${name} without a stored move`, async () => {
    pane = dialog;
    await refused("account-move");
    assert.deepEqual(keys, []);
  });
}

void test("park after a local clear hook keeps the last terminal model", async () => {
  const { applyHookEvent } =
    await import("../../services/orchestration/hook-events.js");
  session.hookRoutedAt = new Date().toISOString();
  pane = idleAfterClear.replace("Fable 5.2", "Sonnet 5.5");
  await applyHookEvent("c", "s", {
    hook_event_name: "UserPromptSubmit",
    prompt: "/clear",
  });
  await parkSession("c");
  assert.equal(session.state, "released");
  assert.deepEqual(session.launchModel, {
    model: "claude-sonnet-5-5",
    effort: "medium",
  });
});

void test("park refreshes the launch choice only for an exact status label", async () => {
  session.launchModel = { model: "old", effort: "low" };
  pane = idleAfterClear.replace("Fable 5.2", "Fable 5.2 (1M context)");
  await parkSession("c");
  assert.deepEqual(session.launchModel, { model: "old", effort: "low" });
  session.state = "idle";
  pane = idleAfterClear;
  await parkSession("c");
  assert.deepEqual(session.launchModel, {
    model: "claude-fable-5-2",
    effort: "medium",
  });
});

async function clearSession() {
  const { applyHookEvent } =
    await import("../../services/orchestration/hook-events.js");
  session.state = "working";
  session.hookRoutedAt = new Date().toISOString();
  pane = idleAfterClear;
  await applyHookEvent(card.id, session.id, {
    hook_event_name: "SessionStart",
    source: "clear",
  });
}

void test("Park can release a working session immediately after /clear", async () => {
  await clearSession();
  await parkSession(card.id);
  assert.equal(session.state, "released");
  assert.deepEqual(keys, ["/exit", "Enter"]);
});

for (const condition of [
  "hook-turn",
  "turn-state",
  "pane-busy",
  "session-working",
]) {
  void test(`Park logs ${condition} when it refuses a running turn`, async (t) => {
    card.id = "12345678-private";
    if (condition === "hook-turn") {
      t.after(() => forgetCardStatus(card.id, session.id));
      await turnStarted(
        { cardId: card.id, sessionId: session.id },
        "Run the tests.",
      );
    }
    if (condition === "turn-state") {
      await clearSession();
      pane += "\n  esc to interrupt";
    }
    if (condition === "pane-busy") pane = "✻ Thinking…\n" + idleAfterClear;
    if (condition === "session-working") session.state = "working";
    const warn = t.mock.method(console, "warn", () => undefined);
    await refused("turn-running");
    assert.deepEqual(
      warn.mock.calls.map((call) => call.arguments),
      [[`[park] ${card.id} turn-running ${condition}`]],
    );
    assert.deepEqual(keys, []);
  });
}
