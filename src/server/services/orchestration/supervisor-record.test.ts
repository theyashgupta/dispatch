import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import type { Card, Session } from "../../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const {
  continueText,
  isAccountChangeFailure,
  markNeedsInput,
  moveToNeedsInput,
  record,
  rootOf,
} = await import("./supervisor-record.js");
const { loopFilePath } = await import("../domain/loop-progress.js");
const { LOOP_PROGRESS, SBX, setupSupervisedBoard } =
  await import("../../test-support/supervised-session.js");

await setupSupervisedBoard();
after(() => env.cleanup());

void test("isAccountChangeFailure recognizes an unfinished move with the terminal on the target", () => {
  assert.equal(
    isAccountChangeFailure(
      "resume: The move to Team did not finish. The terminal is on Team. Open the terminal.",
    ),
    true,
  );
});

async function startedCard(title: string) {
  const created = await store.createLocalCard(SBX, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: path.join(env.root, title),
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = () => store.getCard(created.id)!;
  const session = () =>
    card().sessions!.find((s) => s.id === card().activeSessionId)!;
  return { card, session };
}

const rows = (cardId: string, kind: string) =>
  store
    .listOrchestrationEvents(SBX, 0, 500)
    .filter((e) => e.cardId === cardId && e.kind === kind);

void test("record appends one supervisor_action event with the board key, card and session ids", async () => {
  const { card, session } = await startedCard("record-one");
  record(card(), session(), { action: "continue", result: "confirmed" });
  const added = rows(card().id, "supervisor_action");
  assert.equal(added.length, 1);
  assert.equal(added[0].boardKey, SBX);
  assert.equal(added[0].cardId, card().id);
  assert.equal(added[0].sessionId, session().id);
  assert.deepEqual(added[0].data, { action: "continue", result: "confirmed" });
});

void test("markNeedsInput writes the state and reason, moves the card once and appends one state and one action row", async () => {
  const { card, session } = await startedCard("needs");
  assert.notEqual(card().column, "needs_input");
  await markNeedsInput(card(), session(), "supervisor_gave_up", "idle twice");
  assert.equal(session().state, "needs_input");
  assert.equal(session().stateReason, "supervisor_gave_up");
  assert.equal(card().column, "needs_input");
  const states = rows(card().id, "supervisor_state");
  assert.equal(states.length, 1);
  assert.equal(states[0].sessionId, session().id);
  assert.equal(states[0].data.to, "needs_input");
  assert.equal(states[0].data.reason, "supervisor_gave_up");
  assert.equal(states[0].data.evidence, "idle twice");
  const actions = rows(card().id, "supervisor_action");
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0].data, {
    action: "needs_input",
    reason: "supervisor_gave_up",
    evidence: "idle twice",
  });
  const marker = card().lastMarker;
  assert.match(String(marker), /^supervisor:/);
  await markNeedsInput(card(), session(), "usage_stop", "again");
  assert.equal(card().lastMarker, marker);
  assert.equal(card().column, "needs_input");
  assert.equal(session().stateReason, "usage_stop");
});

const ENGINE = {
  active: false,
  iteration: null,
  sessionId: null,
  handoffPending: false,
  startedAt: null,
};

async function doneCard(
  title: string,
  closed: boolean | null,
  completion: "running" | "complete" = "running",
) {
  const made = await startedCard(title);
  await store.setLoopProgress(made.card().id, {
    ...LOOP_PROGRESS,
    completion,
    engine: closed === null ? null : { ...ENGINE, closed },
  });
  await store.applyMarker(
    made.card().id,
    made.session().id,
    "agent_done",
    undefined,
    "DONE built",
    "status_agent_done",
  );
  return made;
}

void test("moveToNeedsInput keeps a finished card with a closed loop engine in Agent done with its DONE marker", async () => {
  const { card, session } = await doneCard("done-keep", true);
  assert.equal(card().column, "agent_done");
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "agent_done");
  assert.equal(card().lastMarker, "DONE built");
});

void test("moveToNeedsInput moves an Agent done card with a DONE marker and an open loop engine", async () => {
  const { card, session } = await doneCard("done-open", false);
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "needs_input");
});

void test("moveToNeedsInput keeps an Agent done card with a DONE marker and a complete loop whose engine is open", async () => {
  const { card, session } = await doneCard("done-complete", false, "complete");
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "agent_done");
  assert.equal(card().lastMarker, "DONE built");
});

void test("moveToNeedsInput keeps an Agent done card with a DONE marker and a complete loop that has no engine", async () => {
  const { card, session } = await doneCard(
    "done-complete-no-engine",
    null,
    "complete",
  );
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "agent_done");
});

void test("moveToNeedsInput moves an Agent done card with a DONE marker and no loop engine", async () => {
  const { card, session } = await doneCard("done-no-engine", null);
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "needs_input");
});

void test("moveToNeedsInput still moves an Agent done card whose marker is not a DONE key", async () => {
  const { card, session } = await startedCard("done-narrow");
  await store.applyMarker(
    card().id,
    session().id,
    "agent_done",
    undefined,
    "supervisor:x",
    "status_agent_done",
  );
  assert.equal(card().column, "agent_done");
  await moveToNeedsInput(card(), session(), "idle");
  assert.equal(card().column, "needs_input");
  assert.match(String(card().lastMarker), /^supervisor:/);
});

void test("continueText names the loop progress and resume files for the restart duty", async () => {
  const { card, session } = await startedCard("continue");
  await store.setLoopProgress(card().id, LOOP_PROGRESS);
  const root = rootOf(card(), session());
  const text = continueText(
    { ...card(), source: "group" },
    session(),
    "restart",
  );
  assert.ok(text.startsWith("The loop stopped without a marker."));
  assert.ok(
    text.includes(
      path.join(root, loopFilePath(LOOP_PROGRESS.slug, "progress.md")),
    ),
  );
  assert.ok(
    text.includes(
      path.join(root, loopFilePath(LOOP_PROGRESS.slug, "resume.md")),
    ),
  );
});

const DUTIES = [
  "restart",
  "api_error",
  "sleep_cut",
  "resume",
  "usage_limit",
] as const;

void test("continueText names the feature state and resume files for a single PRD loop", () => {
  const card = {
    workspacePath: "/root",
    loopProgress: {
      ...LOOP_PROGRESS,
      slug: "demo-feature",
      prdFile: "repo/.planning/prds/demo.md",
    },
  } as unknown as Card;
  for (const duty of DUTIES) {
    const text = continueText(card, {} as Session, duty);
    assert.ok(
      text.includes(
        "Read /root/repo/.planning/demo-feature/state.md and /root/repo/.planning/demo-feature/resume.md, then continue the loop from the lowest phase with no gate=pass line.",
      ),
      duty,
    );
    assert.ok(!text.includes(".roadmap"), duty);
  }
});

void test("continueText keeps the group text for a group loop", () => {
  const group = {
    source: "group",
    workspacePath: "/root",
    loopProgress: LOOP_PROGRESS,
  };
  for (const duty of DUTIES) {
    const text = continueText(group as unknown as Card, {} as Session, duty);
    assert.ok(
      text.endsWith(
        "Read /root/.roadmap/sbx-loop/progress.md and /root/.roadmap/sbx-loop/resume.md, then continue the loop from the recorded position.",
      ),
      duty,
    );
  }
});

void test("continueText only asks to continue for a single loop with no usable feature folder", () => {
  for (const prdFile of ["../x/.planning/prds/demo.md", "repo/prds/demo.md"]) {
    const card = {
      workspacePath: "/root",
      loopProgress: { ...LOOP_PROGRESS, prdFile },
    };
    for (const duty of DUTIES) {
      const text = continueText(card as unknown as Card, {} as Session, duty);
      assert.ok(text.endsWith(" Continue from where you stopped."), duty);
      assert.ok(!text.includes(".roadmap"), duty);
    }
  }
});

void test("continueText only asks to continue for a launched ticket card whose loop has no PRD file", () => {
  const card = {
    source: "local",
    launch: { direction: "x" },
    workspacePath: "/root",
    loopProgress: { ...LOOP_PROGRESS, slug: "demo", roadmapFile: "" },
  } as unknown as Card;
  assert.equal(card.loopProgress?.prdFile, undefined);
  for (const duty of DUTIES) {
    const text = continueText(card, {} as Session, duty);
    assert.ok(text.endsWith(" Continue from where you stopped."), duty);
    assert.ok(!text.includes(".roadmap"), duty);
  }
});

void test("continueText without a loop only asks to continue", async () => {
  const { card, session } = await startedCard("no-loop");
  assert.equal(
    continueText(card(), session(), "api_error"),
    "The last turn ended on an API error. Continue from where you stopped.",
  );
});

void test("rootOf prefers the session workspace path over the card one and never reads the workspace folder", () => {
  const card = { workspacePath: "/card/path" } as Card;
  const withPath = {
    workspacePath: "/session/root",
    workspace: { folder: "/source/folder", repos: [] },
  } as unknown as Session;
  const folderOnly = {
    workspace: { folder: "/source/folder", repos: [] },
  } as unknown as Session;
  assert.equal(rootOf(card, withPath), "/session/root");
  assert.equal(rootOf(card, folderOnly), "/card/path");
  assert.equal(rootOf({} as unknown as Card, folderOnly), "");
});

void test("a failed resume replaces an earlier Needs input reason", async () => {
  const { card, session } = await startedCard("resume-again");
  await store.moveCardManual(card().id, "needs_input");
  await store.setStatusReason(card().id, "limit");
  const text = "resume: Did not move to Team. Still on Default.";
  await markNeedsInput(card(), session(), "resume_failed", text);
  assert.equal(card().statusReason, text);
});

void test("an idle pane after account recovery keeps the move message until work resumes", async () => {
  const { installFakeTmux } = await import("../../test-support/fake-tmux.js");
  const { supervisePane } = await import("./supervisor-registry.js");
  installFakeTmux(env);
  const { card, session } = await startedCard("move-recovered");
  const text = "resume: Did not move to Team. Still on Default.";
  await markNeedsInput(card(), session(), "resume_failed", text);
  const ids = {
    cardId: card().id,
    sessionId: session().id,
    tmuxSession: session().tmuxSession!,
  };
  const pane = "❯ \n  ? for shortcuts";
  const now = Date.now();
  for (const minute of [0, 1, 2, 3]) {
    await supervisePane({ ...ids, pane }, now + minute * 60_000);
  }
  assert.equal(session().stateReason, "resume_failed");
  assert.equal(card().statusReason, text);
  await supervisePane(
    { ...ids, pane: "✻ Working… (6s · esc to interrupt)\n" + pane },
    now + 240_000,
  );
  assert.equal(session().state, "working");
});
