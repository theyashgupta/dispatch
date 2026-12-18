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
beforeEach(() => {
  session = { id: "s", state: "released", claudeSessionId: "saved" } as Session;
  card = { id: "c", activeSessionId: "s", sessions: [session] } as Card;
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => card,
      isStarting: () => false,
      setStatusReason: (_, value) => {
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
});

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
