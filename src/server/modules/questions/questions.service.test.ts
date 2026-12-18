import { permissionPost } from "../../test-support/held-question.js";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { StreamStatus } from "../../../shared/stream-session.js";
import type { Card, Session } from "../../../shared/types.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { HookReply } from "./questions.service.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { registerHookToken, unregisterHookToken } =
  await import("../../services/orchestration/hook-tokens.js");
const {
  answerQuestion,
  dropQuestions,
  holdQuestion,
  holdPermission,
  permissionHeld,
  questionOpen,
  releaseQuestion,
  withHeldQuestions,
} = await import("./questions.service.js");
test.after(() => env.cleanup());

const S = "s1";
const FROM = { cardId: "c1", sessionId: S };
const ID = "hook:t1";
const INPUT = {
  questions: [
    { question: "Which?", options: [{ label: "A" }, { label: "B" }] },
  ],
  metadata: { kept: true },
};
const IDLE: StreamStatus = {
  alive: true,
  turn: "idle",
  queued: 0,
  requests: [],
  terminal: true,
  notice: null,
  unsent: null,
};

let session: Partial<Session>;
let activeSessionId: string;
let flips: string[];

beforeEach(() => {
  session = { id: S, tmuxSession: "dsp-1" };
  activeSessionId = S;
  flips = [];
  setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
  setBoardRepository(
    fakeBoardRepository({
      getCard: (id) =>
        id === "c1"
          ? ({ id, activeSessionId, sessions: [session] } as unknown as Card)
          : undefined,
      applyMarker: () => Promise.resolve(),
      flipBack: (id, sessionId) => {
        flips.push(`${id}/${sessionId}`);
        return Promise.resolve(true);
      },
      clearNotice: () => Promise.resolve(),
      clearLastMarker: () => Promise.resolve(),
    }),
  );
});
afterEach(() => dropQuestions(S));

/** Post one question and collect what the script would get. */
function post(over: Record<string, unknown> = {}) {
  const replies: (HookReply | null)[] = [];
  const close = holdQuestion(
    FROM,
    {
      tool_name: "AskUserQuestion",
      tool_use_id: "t1",
      tool_input: INPUT,
      ...over,
    },
    (reply) => replies.push(reply),
  );
  return { replies, close };
}
const requestIds = () => withHeldQuestions(S, IDLE).requests.map((r) => r.id);

void test("a held question is a question request and a running turn", () => {
  const { replies } = post();
  const status = withHeldQuestions(S, IDLE);
  const [request] = status.requests;
  assert.equal(status.turn, "running");
  assert.equal(status.terminal, true);
  assert.equal(request?.id, ID);
  assert.equal(request?.kind, "question");
  assert.equal(request?.toolUseId, "t1");
  assert.equal(request?.canAllowSession, false);
  assert.equal(request?.questions?.[0]?.question, "Which?");
  assert.deepEqual(replies, []);
  assert.equal(withHeldQuestions("other", IDLE), IDLE);
});

void test("an answer allows the call with the stored input and the known questions only, and moves the card", async () => {
  const { replies } = post();
  await answerQuestion(S, ID, {
    choice: "answer",
    answers: { "Which?": "B", "Not asked": "x" },
  });
  assert.deepEqual(replies, [
    {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput: { ...INPUT, answers: { "Which?": "B" } },
      },
    },
  ]);
  assert.equal(questionOpen(S), false);
  assert.deepEqual(flips, ["c1/s1"]);
});

void test("a deny gives the reason to Claude", async () => {
  const { replies } = post();
  await answerQuestion(S, ID, { choice: "deny", message: "Use your judgment" });
  assert.deepEqual(replies, [
    {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "Use your judgment",
      },
    },
  ]);
});

void test("a permission choice or an answer to no known question is refused and the hold stays", async () => {
  const { replies } = post();
  for (const bad of [
    { choice: "allow_once" },
    { choice: "allow_session" },
    { choice: "answer", answers: { other: "x" } },
  ] as const) {
    await assert.rejects(answerQuestion(S, ID, bad), /invalid-answer/);
  }
  assert.deepEqual(replies, []);
  assert.equal(questionOpen(S), true);
  assert.deepEqual(flips, []);
});

void test("a release answers the script with nothing and leaves the card where it is", () => {
  const { replies } = post();
  releaseQuestion(S, ID);
  assert.deepEqual(replies, [null]);
  assert.equal(questionOpen(S), false);
  assert.deepEqual(flips, []);
  assert.throws(() => releaseQuestion(S, ID), /unknown-request/);
});

void test("the newest connection of one tool call wins and the late close of the older one changes nothing", async () => {
  const first = post();
  const second = post();
  assert.deepEqual(requestIds(), [ID]);
  assert.deepEqual(first.replies, [null]);
  first.close();
  assert.equal(questionOpen(S), true);
  await answerQuestion(S, ID, { choice: "deny" });
  assert.equal(second.replies.length, 1);
  assert.notEqual(second.replies[0], null);
});

void test("two questions of one session are two requests and the card moves after the last", async () => {
  post();
  post({ tool_use_id: "t2" });
  assert.deepEqual(requestIds(), [ID, "hook:t2"]);
  await answerQuestion(S, ID, { choice: "deny" });
  assert.deepEqual(flips, []);
  await answerQuestion(S, "hook:t2", { choice: "deny" });
  assert.deepEqual(flips, ["c1/s1"]);
});

void test("a session holds 16 questions at most, and a repost of a held one still replaces it", () => {
  for (let i = 1; i <= 16; i += 1) post({ tool_use_id: `t${i}` });
  const extra = post({ tool_use_id: "t17" });
  assert.deepEqual(extra.replies, [null]);
  assert.equal(requestIds().length, 16);
  assert.equal(requestIds().includes("hook:t17"), false);
  const again = post({ tool_use_id: "t16" });
  assert.deepEqual(again.replies, []);
  assert.equal(requestIds().length, 16);
});

void test("a closed connection ends the hold", () => {
  const { close } = post();
  close();
  assert.equal(questionOpen(S), false);
});

void test("a dropped or replaced token ends the hold of its session only", () => {
  registerHookToken("old", "c1", S);
  const first = post();
  unregisterHookToken("unknown");
  assert.equal(questionOpen(S), true);
  registerHookToken("new", "c1", S, "old");
  assert.deepEqual(first.replies, [null]);
  const second = post();
  unregisterHookToken("new");
  assert.deepEqual(second.replies, [null]);
  assert.equal(questionOpen(S), false);
});

void test("a question the chat cannot show is not held", () => {
  const refused = (over: Record<string, unknown> = {}) => {
    assert.deepEqual(post(over).replies, [null]);
    assert.equal(questionOpen(S), false);
  };
  refused({ agent_id: "agent-1" });
  activeSessionId = "another";
  refused();
  activeSessionId = S;
  session = { id: S, runtime: "stream" };
  refused();
  session = { id: S, tmuxSession: "dsp-1" };
  setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
  refused();
});

void test("a stream session whose conversation is open in a terminal is held", () => {
  session = { id: S, runtime: "stream", tmuxSession: "dsp-1" };
  post();
  assert.equal(questionOpen(S), true);
});

const { permissionCall } = await import("../providers/index.js");
const PID = "hook:p-10-1000";
const permissions = () =>
  withHeldQuestions(S, IDLE).requests.filter((r) => r.kind === "permission");
function permit(id = "10-1000", over: Record<string, unknown> = {}) {
  const replies: unknown[] = [];
  const close = holdPermission(FROM, { ...permissionPost, ...over }, id, (r) =>
    replies.push(r),
  );
  return { replies, close };
}
const { openPermissionWait, closePermissionWait, permissionWaitOf } =
  await import("../card-status/index.js");

for (const choice of ["allow_once", "deny"] as const) {
  void test(`permission ${choice} replies once and closes the wait`, async () => {
    await openPermissionWait("c1", S, "Bash");
    const h = permit();
    await new Promise(setImmediate);
    const [view] = permissions();
    assert.equal(view.id, PID);
    assert.equal(view.account, "Default");
    assert.equal(view.folder, permissionPost.cwd);
    assert.deepEqual(
      view.options?.map((o) => o.id),
      ["allow_once", "deny"],
    );
    assert.equal(questionOpen(S), false);
    assert.ok(permissionHeld(S));
    await answerQuestion(
      S,
      PID,
      choice === "deny" ? { choice, message: "No thanks" } : { choice },
    );
    assert.deepEqual(h.replies, [
      {
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision:
            choice === "deny"
              ? { behavior: "deny", message: "No thanks" }
              : { behavior: "allow" },
        },
      },
    ]);
    assert.equal(permissionWaitOf("c1", S), undefined);
    assert.equal(permissionHeld(S), false);
    await assert.rejects(
      answerQuestion(S, PID, { choice: "deny" }),
      /unknown-request/,
    );
  });
}
void test("an unoffered permission cannot be granted", async () => {
  const h = permit();
  await assert.rejects(answerQuestion(S, PID, { choice: "allow_session" }), {
    name: "ConflictError",
  });
  assert.deepEqual(h.replies, []);
  dropQuestions(S);
  const long = permit("10-1000", {
    tool_input: { command: "x".repeat(300 * 1024) },
  });
  assert.deepEqual(
    permissions()[0].options?.map((o) => o.id),
    ["deny"],
  );
  await assert.rejects(answerQuestion(S, PID, { choice: "allow_once" }), {
    name: "ConflictError",
  });
  assert.deepEqual(long.replies, []);
});
for (const end of ["release", "terminal No", "timeout"]) {
  void test(`${end} leaves a terminal record until the wait closes`, async () => {
    await openPermissionWait("c1", S, "Bash");
    const h = permit();
    if (end === "release") releaseQuestion(S, PID);
    else h.close();
    assert.deepEqual(h.replies, [null]);
    assert.equal(permissionHeld(S), false);
    assert.deepEqual(permissions()[0].options, []);
    assert.ok(permissionWaitOf("c1", S));
    for (const choice of ["deny", "allow_once"] as const)
      await assert.rejects(answerQuestion(S, PID, { choice }), {
        name: "ConflictError",
      });
    await closePermissionWait("c1", S);
    assert.deepEqual(requestIds(), []);
    assert.deepEqual(h.replies, [null]);
  });
}
void test("two equal simultaneous calls both fall back to the terminal (not measured)", () => {
  const a = permit(),
    b = permit("11-1000");
  assert.deepEqual(a.replies, [null]);
  assert.deepEqual(b.replies, [null]);
  assert.equal(permissionHeld(S), false);
  assert.deepEqual(
    permissions().map((r) => r.options),
    [[], []],
  );
});
void test("a retry replaces its connection and the same id can return after restart", async () => {
  const first = permit();
  const next = permit();
  first.close();
  assert.deepEqual(first.replies, [null]);
  assert.ok(permissionHeld(S));
  next.close();
  assert.deepEqual(next.replies, [null]);
  const retry = permit();
  assert.ok(permissionHeld(S));
  dropQuestions(S);
  assert.deepEqual(retry.replies, [null]);
  const restarted = permit();
  await answerQuestion(S, PID, { choice: "deny" });
  assert.ok(restarted.replies[0]);
});
void test("subagents and calls over the socket cap are terminal only", () => {
  assert.deepEqual(permit("9-1000", { agent_id: "child" }).replies, [null]);
  assert.deepEqual(permissions()[0].options, []);
  for (let i = 0; i < 16; i++)
    assert.deepEqual(post({ tool_use_id: "q" + i }).replies, []);
  assert.deepEqual(permit().replies, [null]);
  assert.deepEqual(permissions()[1].options, []);
  assert.equal(questionOpen(S), true);
});
void test("a dropped token silently releases both kinds of request", () => {
  registerHookToken("permission", "c1", S);
  const q = post(),
    p = permit();
  assert.deepEqual(requestIds(), [ID, PID]);
  unregisterHookToken("permission");
  assert.deepEqual(q.replies, [null]);
  assert.deepEqual(p.replies, [null]);
  assert.deepEqual(requestIds(), []);
});
void test("pane status, stream children and pause tools never hold permissions", () => {
  assert.deepEqual(permit("1-1", { tool_name: "AskUserQuestion" }).replies, [
    null,
  ]);
  assert.deepEqual(permit("1-1", { tool_name: "ExitPlanMode" }).replies, [
    null,
  ]);
  session = { id: S, runtime: "stream" };
  assert.deepEqual(permit().replies, [null]);
  session = { id: S, tmuxSession: "dsp-1" };
  setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
  assert.deepEqual(permit().replies, [null]);
  assert.deepEqual(requestIds(), []);
});

void test("an arriving permission survives the previous wait finishing its queued write", async () => {
  await openPermissionWait("c1", S, "Bash");
  permit();
  const answered = answerQuestion(S, PID, { choice: "allow_once" });
  const next = permit("11-1000");
  await answered;
  assert.deepEqual(next.replies, []);
  await answerQuestion(S, "hook:p-11-1000", { choice: "deny" });
});

void test("the panel never exposes an unlabelled permission while the account loads", async () => {
  session.claudeAccountId = "77777777-7777-4777-8777-777777777777";
  permit();
  assert.ok(permissionHeld(S));
  assert.deepEqual(permissions(), []);
  await waitFor(
    () => Promise.resolve(permissions().length === 1),
    2000,
    "permission account label",
  );
  assert.equal(permissions()[0].account, "Unknown account");
});

void test("closing one permission wait keeps a different dialog visible and answerable", async () => {
  await openPermissionWait("c1", S, "Bash", permissionCall(permissionPost));
  const first = permit();
  const second = permit("11-1000", { tool_input: { command: "pwd" } });
  await closePermissionWait("c1", S);
  assert.deepEqual(first.replies, [null]);
  assert.deepEqual(second.replies, []);
  assert.deepEqual(requestIds(), ["hook:p-11-1000"]);
  assert.ok(permissionHeld(S));
  await answerQuestion(S, "hook:p-11-1000", { choice: "deny" });
  assert.ok(second.replies[0]);
});

void test("a wait with no call clears every permission and keeps a question", async () => {
  await openPermissionWait("c1", S, "Bash");
  const first = permit();
  const second = permit("11-1000", { tool_input: { command: "pwd" } });
  const question = post();
  await closePermissionWait("c1", S);
  assert.deepEqual(first.replies, [null]);
  assert.deepEqual(second.replies, [null]);
  assert.deepEqual(question.replies, []);
  assert.deepEqual(requestIds(), [ID]);
});

void test("a late terminal-only post after the wait and turn end cannot lock typing", async () => {
  const child = { ...permissionPost, agent_id: "child" };
  await openPermissionWait("c1", S, "Bash", permissionCall(child));
  await closePermissionWait("c1", S);
  dropQuestions(S);
  const late = permit("11-1000", child);
  late.close();
  await closePermissionWait("c1", S);
  assert.equal(permissionWaitOf("c1", S), undefined);
  assert.deepEqual(late.replies, [null]);
  assert.equal(permissionHeld(S), false);
});
