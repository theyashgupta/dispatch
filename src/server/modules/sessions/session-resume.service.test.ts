import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { Card, Session } from "../../../shared/types.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { PARK_REFUSALS } = await import("../../../shared/session-park.js");
const { resumeParkedSession, resumeTools } =
  await import("./session-resume.service.js");
after(() => env.cleanup());
let session: Session;
let card: Card;
function setupResume(tmuxSession?: string) {
  session = {
    id: "s",
    state: "released",
    claudeSessionId: "saved",
    tmuxSession,
  } as Session;
  card = {
    id: "c",
    activeSessionId: "s",
    sessions: [session],
    tmuxSession,
  } as Card;
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => card,
      isStarting: () => false,
      isCleaningUp: () => card.cleaningUp === true,
      getBoard: () => undefined,
      setStatusReason: (_, value, expected) => {
        if (expected !== undefined && (card.statusReason ?? null) !== expected)
          return Promise.resolve();
        card.statusReason = value ?? undefined;
        return Promise.resolve();
      },
      setSessionStateIfSession: (_, id, state) => {
        assert.equal(id, session.id);
        session.state = state;
        return Promise.resolve(true);
      },
      appendOrchestrationEvent: (event) => ({ ...event, id: 1 }),
    }),
  );
}
beforeEach(() => setupResume());

void test("resume joins one launch and clears the notice after readiness", async (t) => {
  const launch = t.mock.method(resumeTools, "runClaude", () => {
    assert.equal(card.statusReason, "Resuming the session");
    assert.equal(session.state, "released");
    return Promise.resolve("launched");
  });
  const first = resumeParkedSession("c");
  assert.equal(first, resumeParkedSession("c"));
  await first;
  assert.equal(launch.mock.callCount(), 1);
  assert.equal(session.state, "idle");
  assert.equal(card.statusReason, undefined);
});

for (const reason of ["resume-failed", "resume-not-ready"] as const) {
  void test(reason + " keeps the conversation parked", async (t) => {
    t.mock.method(resumeTools, "runClaude", () => Promise.resolve(reason));
    await assert.rejects(resumeParkedSession("c"), {
      details: { reason, text: PARK_REFUSALS[reason] },
    });
    assert.equal(session.state, "released");
    assert.equal(card.statusReason, undefined);
  });
}

void test("a message joins the pending launch and sees the same failure", async (t) => {
  const { resumeBeforeInput } = await import("./session-resume.service.js");
  t.mock.method(resumeTools, "runClaude", () =>
    Promise.resolve("resume-failed"),
  );
  const launch = resumeParkedSession(card.id);
  assert.equal(resumeBeforeInput(card), launch);
  await assert.rejects(launch, { code: "resume-refused" });
  session.state = "idle";
  assert.equal(resumeBeforeInput(card), undefined);
});

void test("lost terminal recovery waits for the saved conversation", async (t) => {
  card.sessionLost = true;
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("no-session"));
  const recovery = t.mock.method(resumeTools, "resumeSession", () => {
    assert.equal(session.state, "released");
    card.sessionLost = false;
    return Promise.resolve();
  });
  await resumeParkedSession(card.id);
  assert.deepEqual(recovery.mock.calls[0].arguments, ["c", "parked"]);
  assert.equal(session.state, "idle");
});

void test("a terminal lost during recovery stays parked", async (t) => {
  card.sessionLost = true;
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("no-session"));
  t.mock.method(resumeTools, "resumeSession", () => Promise.resolve());
  await assert.rejects(resumeParkedSession(card.id), {
    code: "resume-refused",
  });
  assert.equal(session.state, "released");
});

void test("an alias and the canonical card id share one launch", async (t) => {
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("launched"));
  const alias = resumeParkedSession("alias");
  const canonical = resumeParkedSession(card.id);
  await Promise.all([alias, canonical]);
  assert.equal(alias, canonical);
});

void test("a readiness timeout after reboot is reported separately", async (t) => {
  const { StartStepError } =
    await import("../../services/orchestration/steps.js");
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("no-session"));
  t.mock.method(resumeTools, "resumeSession", () =>
    Promise.reject(
      new StartStepError("starting claude", "waiting", "repl-timeout"),
    ),
  );
  await assert.rejects(resumeParkedSession(card.id), {
    details: {
      reason: "resume-not-ready",
      text: PARK_REFUSALS["resume-not-ready"],
    },
  });
  assert.equal(session.state, "released");
});

void test("cleanup refuses before launch", async (t) => {
  card.cleaningUp = true;
  const launch = t.mock.method(resumeTools, "runClaude", () =>
    Promise.resolve("launched"),
  );
  await assert.rejects(resumeParkedSession(card.id), {
    code: "resume-refused",
    details: { reason: "resume-failed", text: PARK_REFUSALS["resume-failed"] },
  });
  assert.equal(launch.mock.callCount(), 0);
});

void test("a resume restores the previous reason and respects a newer notice", async (t) => {
  card.statusReason = "Earlier";
  let newer = false;
  t.mock.method(resumeTools, "runClaude", () => {
    if (newer) card.statusReason = "Changed";
    return Promise.resolve("launched");
  });
  await resumeParkedSession(card.id);
  assert.equal(card.statusReason, "Earlier");
  session.state = "released";
  newer = true;
  await resumeParkedSession(card.id);
  assert.equal(card.statusReason, "Changed");
});

void test("a parked message observes the memory floor", async (t) => {
  const { resumeBeforeInput } = await import("./session-resume.service.js");
  t.mock.method(resumeTools, "memoryCheck", () => ({
    ok: false,
    reason: "Low memory",
  }));
  const launch = t.mock.method(resumeTools, "runClaude", () =>
    Promise.resolve("launched"),
  );
  await assert.rejects(resumeBeforeInput(card)!, {
    code: "resume-refused",
    details: {
      reason: "memory-pressure",
      text: PARK_REFUSALS["memory-pressure"],
    },
  });
  assert.equal(launch.mock.callCount(), 0);
});

for (const [pane, prompt, state] of [
  ["esc to interrupt", false, "working"],
  ["? for shortcuts", false, "idle"],
  ["$ ", true, "released"],
] as const) {
  void test("a readiness failure reflects the pane " + state, async (t) => {
    setupResume("term");
    t.mock.method(resumeTools, "runClaude", () =>
      Promise.resolve("resume-not-ready"),
    );
    t.mock.method(resumeTools, "paneAtPrompt", () => Promise.resolve(prompt));
    t.mock.method(resumeTools, "capturePane", () => Promise.resolve(pane));
    await assert.rejects(resumeParkedSession(card.id), {
      code: "resume-refused",
    });
    assert.equal(session.state, state);
  });
}

void test("Run and reconnect route a lost parked card through the saved id guard", async () => {
  const { runClaude } =
    await import("../../services/orchestration/run-claude.js");
  const { reconnectTerminal } =
    await import("../../services/orchestration/resume-session.js");
  card.sessionLost = true;
  delete session.claudeSessionId;
  for (const launch of [runClaude, reconnectTerminal]) {
    await assert.rejects(launch(card.id), {
      details: {
        reason: "no-conversation",
        text: PARK_REFUSALS["no-conversation"],
      },
    });
  }
});

void test("cleanup starting after the shell check blocks recovery", async (t) => {
  t.mock.method(resumeTools, "runClaude", () => {
    card.cleaningUp = true;
    return Promise.resolve("no-session");
  });
  const recover = t.mock.method(resumeTools, "resumeSession", () =>
    Promise.resolve(),
  );
  await assert.rejects(resumeParkedSession(card.id), {
    code: "resume-refused",
  });
  assert.equal(recover.mock.callCount(), 0);
});

void test("Run, Reconnect and input join the same parked recovery", async (t) => {
  const { runClaude } =
    await import("../../services/orchestration/run-claude.js");
  const { reconnectTerminal } =
    await import("../../services/orchestration/resume-session.js");
  const { isResuming, resumeBeforeInput } =
    await import("./session-resume.service.js");
  const launch = t.mock.method(resumeTools, "runClaude", () =>
    Promise.resolve("launched"),
  );
  const run = runClaude(card.id);
  const reconnect = reconnectTerminal(card.id);
  assert.ok(isResuming(card.id));
  const pending = resumeBeforeInput(card);
  assert.equal(pending, resumeParkedSession(card.id));
  assert.equal(await run, "launched");
  await Promise.all([reconnect, pending]);
  assert.equal(launch.mock.callCount(), 1);
  assert.equal(session.state, "idle");
  assert.equal(isResuming(card.id), false);
});

for (const text of ["hello", "/clear"]) {
  void test("send " + text + " after a parked resume", async (t) => {
    const fs = await import("node:fs");
    const { SEND_TIMING } =
      await import("../../services/orchestration/supervisor-send.js");
    const { resumeBeforeInput } = await import("./session-resume.service.js");
    setupResume("term");
    t.mock.method(resumeTools, "memoryCheck", () => ({ ok: true }));
    t.mock.method(resumeTools, "runClaude", () => Promise.resolve("launched"));
    const { userSendInput } =
      await import("../../services/orchestration/session-input.js");
    const timing = { ...SEND_TIMING };
    t.after(() => {
      Object.assign(SEND_TIMING, timing);
    });
    Object.assign(SEND_TIMING, {
      readyMs: 0,
      settleMs: 0,
      confirmMs: 0,
      pollMs: 1,
    });
    const file = env.root + "/messages.jsonl";
    session.transcriptPath = file;
    fs.writeFileSync(file, "");
    const footer = "  Sonnet 5.5 · medium  │  ░░░░░░░░░░  warming up";
    const menu =
      "\n  ❯ /clear      Start a new session with empty context\n    /compact    Clear conversation history but keep a summary";
    const box = (value: string) =>
      "❯ " +
      value +
      "\n" +
      "─".repeat(40) +
      (value === "/clear" ? menu : "") +
      "\n" +
      footer;
    const pane = env.root + "/screen";
    fs.writeFileSync(pane, box(""));
    fs.writeFileSync(
      env.binDir + "/tmux",
      `#!/bin/bash
case "$*" in
  *capture-pane*) cat '${pane}' ;;
  *send-keys*"-l "*"${text}") echo '${box(text)}' > '${pane}' ;;
  *send-keys*Enter) grep -q '^❯ ${text}$' '${pane}' || exit 1
    echo '${box("")}' > '${pane}'
    echo '{"type":"user","message":{"role":"user","content":"${text}"}}' >> '${file}' ;;
esac
`,
      { mode: 0o755 },
    );
    await resumeBeforeInput(card);
    assert.equal(session.state, "idle");
    fs.writeFileSync(pane, box("queued"));
    await assert.rejects(userSendInput(card, text), {
      code: "session-state-refused",
      details: { reason: "Send or clear the draft in the terminal first." },
    });
    assert.equal(fs.readFileSync(file, "utf8"), "");
    fs.writeFileSync(pane, box(""));
    assert.equal(await userSendInput(card, text), "confirmed");
    assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").length, 1);
  });
}
