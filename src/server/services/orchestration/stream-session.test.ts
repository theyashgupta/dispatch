import { Server } from "node:http";
import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { SBX, setupSupervisedBoard } =
  await import("../../test-support/supervised-session.js");
const { fakeStreamArgv, writeFakeClaudeStream, writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
const stream = await import("./stream-session.js");
const { transcriptPage } = await import("./session-transcript.js");
const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
const { projectsDirOf } = await import("../../modules/providers/index.js");

await setupSupervisedBoard();
const script = writeFakeClaudeStream(env.binDir);
after(async () => {
  await stream.stopAllStreams();
  env.cleanup();
});

const ADD_RULE = {
  type: "addRules",
  rules: [{ toolName: "Bash", ruleContent: "ls -1" }],
  behavior: "allow",
  destination: "localSettings",
};
const SET_MODE = {
  type: "setMode",
  mode: "acceptEdits",
  destination: "session",
};

interface Frame {
  type?: string;
  request?: { subtype?: string };
  message?: unknown;
  response?: { response?: Record<string, unknown> };
}

async function streamCard(
  title: string,
  turns: unknown[][],
  fork = false,
  startCost = 0,
  extra: Record<string, unknown> = {},
) {
  const card = await store.createLocalCard(SBX, title, "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `fork-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  await store.setSessionRuntime(card.id, sessionId, "stream");
  if (!fork) await store.detachSessionTerminal(card.id, sessionId);
  const dir = fs.mkdtempSync(path.join(env.root, `${title}-`));
  const scenarioFile = path.join(dir, "scenario.json");
  const log = path.join(dir, "log.jsonl");
  fs.writeFileSync(
    scenarioFile,
    JSON.stringify({ turns, startCost, ...extra }),
  );
  const launch = (extra: string[] = []) => ({
    argv: fakeStreamArgv(script, extra),
    env: {
      FAKE_CLAUDE_STREAM_SCENARIO: scenarioFile,
      FAKE_CLAUDE_STREAM_LOG: log,
    },
    cwd: dir,
  });
  const entries = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { argv?: string[]; stdin?: string })
      : [];
  const stdin = () =>
    entries()
      .filter((e) => e.stdin !== undefined)
      .map((e) => JSON.parse(e.stdin!) as Frame);
  const session = () =>
    store.getCard(card.id)!.sessions!.find((s) => s.id === sessionId)!;
  const status = () => stream.streamStatus(card.id, sessionId);
  const state = (want: string) =>
    waitFor(
      () => Promise.resolve(session().state === want),
      5_000,
      `state ${want}`,
    );
  return {
    cardId: card.id,
    sessionId,
    launch,
    entries,
    stdin,
    session,
    status,
    state,
  };
}

void test("an answer survives its result and exit until the next turn", async () => {
  const { subscribeChat } = await import("../../shared/session-activity.js");
  const s = await streamCard("answer", [
    [{ type: "message", text: "first" }, { type: "result" }],
    [{ type: "message", text: "second" }, { type: "result" }],
  ]);
  const seen: string[] = [];
  const off = subscribeChat(s.sessionId, (d) => seen.push(d.text));
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await waitFor(
    () =>
      Promise.resolve(s.status().turn === "idle" && seen.at(-1) === "first"),
    5000,
    "first answer",
  );
  await stream.sendStream(s.cardId, s.sessionId, "again");
  assert.equal(seen.at(-1), "first");
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5000,
    "second answer",
  );
  await stream.stopStream(s.sessionId);
  assert.deepEqual(seen, ["first", "first", "second"]);
  off();
});

for (const { name, queue, expected, notice } of [
  { name: "only", queue: [""], expected: [""], notice: null },
  {
    name: "several",
    queue: ["", ""],
    expected: [""],
    notice: "1 queued message was not sent",
  },
  {
    name: "mixed",
    queue: ["", "first", "", "last"],
    expected: ["first", "last"],
    notice: "2 queued messages were not sent",
  },
  {
    name: "trailing",
    queue: ["first", ""],
    expected: ["first"],
    notice: "1 queued message was not sent",
  },
  {
    name: "system",
    queue: ["", null],
    expected: [],
    notice: "1 queued message was not sent",
  },
]) {
  void test(`a stop reports unrestored queued uploads (${name})`, async () => {
    const s = await streamCard("held-" + name, [[{ type: "wait" }]]);
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "ticket");
    for (const typed of queue) {
      const content =
        typed === null ? "Continue" : typed || "Attached files: example.txt";
      assert.equal(
        await stream.sendStream(
          s.cardId,
          s.sessionId,
          content,
          typed === null,
          typed,
        ),
        "queued",
      );
    }
    const stop = await stream.interruptStreamTurn(s.cardId, s.sessionId);
    assert.deepEqual(stop?.dropped, expected);
    await waitFor(
      () => Promise.resolve(s.status().turn === "idle"),
      5000,
      "interrupt settled",
    );
    assert.equal(
      s.status().notice,
      notice === null ? null : notice + ": the turn was stopped.",
    );
    assert.equal(s.status().unsent, null);
  });
}

void test("an interrupt distinguishes a file-only send from a ticket or supervisor turn", async () => {
  const s = await streamCard("file-stop", [
    [{ type: "wait" }],
    [{ type: "wait" }],
    [{ type: "wait" }],
  ]);
  const { cardId, sessionId } = s;
  const body = "Attached files: /tmp/example.txt";
  await stream.startStream(cardId, sessionId, s.launch(), body);
  for (const source of ["ticket", "supervisor", "chat"]) {
    if (source !== "ticket")
      await stream.sendStream(
        cardId,
        sessionId,
        body,
        source === "supervisor",
        "",
      );
    const stop = await stream.interruptStreamTurn(cardId, sessionId);
    assert.equal(stop?.turnText, source === "chat" ? "" : null);
    await waitFor(
      () => Promise.resolve(s.status().turn === "idle"),
      5000,
      "interrupt settled",
    );
  }
});

void test("a turn runs to idle and stdin starts with initialize", async () => {
  const s = await streamCard("basic", [[{ type: "text", text: "hi" }]]);
  const bin = writeFakeClaudeStreamBin(
    fs.mkdtempSync(path.join(env.root, "bin-")),
  );
  await stream.startStream(
    s.cardId,
    s.sessionId,
    { ...s.launch(), argv: [bin] },
    "hello",
  );
  await s.state("idle");
  const frames = s.stdin();
  assert.equal(frames[0]?.type, "control_request");
  assert.equal(frames[0]?.request?.subtype, "initialize");
  assert.deepEqual(frames[1]?.message, { role: "user", content: "hello" });
  assert.deepEqual(s.status(), {
    alive: true,
    turn: "idle",
    queued: 0,
    requests: [],
    terminal: false,
    notice: null,
    unsent: null,
  });
  assert.equal(stream.streamBusy(s.sessionId), false);
  await stream.stopStream(s.sessionId);
  assert.equal(s.status().alive, false);
  assert.equal(s.status().notice, null);
});

void test("a permission request allows for the session with addRules only", async () => {
  const s = await streamCard("perm", [
    [
      {
        type: "ask",
        tool: "Bash",
        input: { command: "ls -1" },
        suggestions: [ADD_RULE, SET_MODE],
      },
    ],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "list");
  await s.state("permission_prompt");
  const [request] = s.status().requests;
  assert.equal(request?.kind, "permission");
  assert.equal(request?.canAllowSession, true);
  assert.equal(request.folder, s.launch().cwd);
  assert.equal(request.account, "Default");
  assert.equal(stream.streamBusy(s.sessionId), true);
  await assert.rejects(
    stream.answerStream(s.cardId, s.sessionId, request.id, {
      choice: "answer",
      answers: {},
    }),
    { name: "ValidationError", message: "invalid-answer" },
  );
  await assert.rejects(
    stream.answerStream(s.cardId, s.sessionId, "nope", {
      choice: "allow_once",
    }),
    { name: "NotFoundError", message: "unknown-request" },
  );
  await stream.answerStream(s.cardId, s.sessionId, request.id, {
    choice: "allow_session",
  });
  await s.state("idle");
  const answer = s.stdin().find((f) => f.type === "control_response");
  assert.deepEqual(answer?.response?.response, {
    behavior: "allow",
    updatedInput: { command: "ls -1" },
    updatedPermissions: [{ ...ADD_RULE, destination: "session" }],
  });
  await stream.stopStream(s.sessionId);
});

void test("a question sets needs_input and a mid-turn message is held until the turn ends", async () => {
  const questions = [
    { question: "Colour?", options: [{ label: "red" }, { label: "blue" }] },
  ];
  const s = await streamCard("question", [
    [
      { type: "ask", tool: "AskUserQuestion", input: { questions } },
      { type: "message", id: "held-reply", text: "First answer" },
    ],
    [{ type: "text", text: "second" }],
  ]);
  const userTexts = () =>
    s
      .stdin()
      .filter((f) => f.type === "user")
      .map((f) => (f.message as { content: string }).content);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "ask me");
  await s.state("needs_input");
  assert.equal(
    await stream.sendStream(s.cardId, s.sessionId, "also this"),
    "queued",
  );
  assert.equal(s.status().queued, 1);
  assert.deepEqual(userTexts(), ["ask me"]);
  const [request] = s.status().requests;
  await stream.answerStream(s.cardId, s.sessionId, request.id, {
    choice: "answer",
    answers: { "Colour?": "blue" },
  });
  await waitFor(
    () => Promise.resolve(userTexts().length === 2),
    5_000,
    "held message written",
  );
  await s.state("idle");
  assert.equal(s.status().queued, 0);
  assert.equal(s.status().turn, "idle");
  assert.deepEqual(userTexts(), ["ask me", "also this"]);
  const { subscribeChat } = await import("../../shared/session-activity.js");
  const replay: string[] = [];
  subscribeChat(s.sessionId, (event) => {
    assert.equal(event.ended, true);
    replay.push(event.text);
  })();
  assert.deepEqual(replay, ["First answer"]);
  const answer = s.stdin().find((f) => f.type === "control_response");
  assert.deepEqual(answer?.response?.response?.updatedInput, {
    questions,
    answers: { "Colour?": "blue" },
  });
  await stream.stopStream(s.sessionId);
});

void test("a cap interrupt holds stored messages with the cap reason before shutdown", async () => {
  const s = await streamCard("cap-interrupt", [[{ type: "wait" }]]);
  const queue = store.messageQueue();
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "review");
  try {
    queue.addMessage({
      id: "cap-interrupt",
      sessionId: s.sessionId,
      ownerId: s.cardId,
      state: "waiting",
      text: "check again",
      files: [],
      system: false,
    });
    assert.equal(
      await stream.interruptStream(s.cardId, s.sessionId, stream.CAP_REASON),
      true,
    );
    const row = queue.records?.find("cap-interrupt");
    assert.equal(row?.state, "held");
    assert.equal(row?.reason, stream.CAP_REASON);
  } finally {
    await stream.stopStream(s.sessionId, stream.CAP_REASON);
  }
  assert.equal(queue.records?.find("cap-interrupt")?.reason, stream.CAP_REASON);
});

void test("a cap interrupt also explains messages held in memory", async () => {
  const s = await streamCard("cached-cap", [[{ type: "wait" }]]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "review");
  try {
    assert.equal(
      await stream.sendStream(s.cardId, s.sessionId, "later"),
      "queued",
    );
    assert.equal(
      await stream.interruptStream(s.cardId, s.sessionId, stream.CAP_REASON),
      true,
    );
    const row = store
      .messageQueue()
      .records?.list(s.sessionId)
      .find((r) => r.text === "later");
    assert.equal(row?.state, "held");
    assert.equal(row?.reason, stream.CAP_REASON);
    assert.match(s.status().notice ?? "", /the spend cap was reached/);
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("interrupt settles the open request and ends the turn idle", async () => {
  const s = await streamCard("interrupt", [
    [{ type: "ask", tool: "Bash", input: { command: "sleep 30" } }],
    [{ type: "wait" }],
  ]);
  assert.equal(await stream.interruptStream(s.cardId, s.sessionId), false);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "run it");
  await s.state("permission_prompt");
  assert.equal(await stream.interruptStream(s.cardId, s.sessionId), true);
  assert.deepEqual(s.status().requests, []);
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  await s.state("idle");
  assert.equal(
    s.stdin().some((frame) => frame.type === "control_response"),
    false,
  );
  assert.equal(await stream.sendStream(s.cardId, s.sessionId, "again"), "sent");
  await s.state("working");
  assert.equal(
    await stream.sendStream(s.cardId, s.sessionId, "held"),
    "queued",
  );
  assert.equal(await stream.interruptStream(s.cardId, s.sessionId), true);
  assert.equal(s.status().queued, 0);
  assert.match(s.status().notice ?? "", /1 queued message was not sent/);
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  assert.equal(await stream.sendStream(s.cardId, s.sessionId, "next"), "sent");
  assert.equal(s.status().notice, null);
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  await s.state("idle");
  assert.equal(
    s.stdin().filter((f) => f.request?.subtype === "interrupt").length,
    2,
  );
  await stream.stopStream(s.sessionId);
});

void test("a rejected rate limit and an error result map to their states", async () => {
  const s = await streamCard("limits", [
    [
      { type: "rate_limit", status: "rejected" },
      { type: "result", subtype: "error_during_execution" },
    ],
    [
      { type: "rate_limit", status: "allowed" },
      { type: "result", subtype: "error_during_execution" },
    ],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  await s.state("usage_limit_wait");
  await stream.sendStream(s.cardId, s.sessionId, "again");
  await s.state("api_error");
  await stream.stopStream(s.sessionId);
});

void test("a crash sets idle with a notice and the next send resumes lazily", async () => {
  const s = await streamCard(
    "crash",
    [[{ type: "crash", code: 3 }]],
    false,
    0,
    { sessionId: "claude-sid-1" },
  );
  await store.startClaudeSession(
    s.cardId,
    s.sessionId,
    "claude-sid-1",
    new Date().toISOString(),
  );
  const calls: (string | undefined)[] = [];
  stream.setStreamLauncher((_cardId, _sessionId, resumeId) => {
    calls.push(resumeId);
    return Promise.resolve(s.launch(resumeId ? ["--resume", resumeId] : []));
  });
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "boom");
  await waitFor(() => Promise.resolve(!s.status().alive), 5_000, "child gone");
  await s.state("idle");
  assert.match(s.status().notice ?? "", /code 3/);
  assert.match(s.status().notice ?? "", /got no answer: "boom"/);
  const sends = await Promise.all([
    stream.sendStream(s.cardId, s.sessionId, "one"),
    stream.sendStream(s.cardId, s.sessionId, "two"),
  ]);
  assert.deepEqual(sends.sort(), ["queued", "sent"]);
  assert.deepEqual(calls, ["claude-sid-1"]);
  assert.equal(s.status().notice, null);
  await s.state("idle");
  const argvs = s
    .entries()
    .filter((e) => e.argv)
    .map((e) => e.argv);
  assert.deepEqual(argvs.at(-1), ["--resume", "claude-sid-1"]);
  await stream.stopStream(s.sessionId);
});

void test("stop denies open requests and writes no state or notice", async () => {
  const s = await streamCard("stop", [
    [{ type: "ask", tool: "Bash", input: { command: "rm x" } }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "do it");
  await s.state("permission_prompt");
  await stream.stopStream(s.sessionId);
  assert.equal(s.status().alive, false);
  assert.equal(s.status().notice, null);
  assert.equal(stream.streamBusy(s.sessionId), false);
  const deny = s.stdin().find((f) => f.type === "control_response");
  assert.equal(deny?.response?.response?.behavior, "deny");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.session().state, "permission_prompt");
});

void test("send refuses while a forked terminal is open, and an unknown session is 404", async () => {
  const s = await streamCard("fork", [], true);
  await assert.rejects(stream.sendStream(s.cardId, s.sessionId, "x"), {
    name: "ConflictError",
    message: "terminal-open",
  });
  assert.equal(s.status().terminal, true);
  await assert.rejects(stream.sendStream(s.cardId, "no-such", "x"), {
    name: "NotFoundError",
  });
});

void test("a lost turn shows the restart notice until the process runs", async () => {
  const s = await streamCard("lost", []);
  await store.setSessionStateIfSession(
    s.cardId,
    s.sessionId,
    "idle",
    "turn_lost",
  );
  assert.match(s.status().notice ?? "", /Dispatch restarted/);
});

void test("an unknown control request is refused with an error answer and a notice", async () => {
  const s = await streamCard("unknown", [
    [{ type: "ask", subtype: "mcp_message", tool: "x" }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await s.state("idle");
  const refusal = s.stdin().find((f) => f.type === "control_response") as
    | { response?: { subtype?: string } }
    | undefined;
  assert.equal(refusal?.response?.subtype, "error");
  assert.match(s.status().notice ?? "", /mcp_message/);
  await stream.stopStream(s.sessionId);
});

void test("each turn adds its own cost, not the process total", async () => {
  const s = await streamCard("cost", [
    [
      { type: "message", model: "x" },
      {
        type: "result",
        cost: 0.25,
        modelUsage: {
          x: { contextWindow: 1000000 },
          y: { contextWindow: 2000000 },
        },
      },
    ],
    [{ type: "result", cost: 0.5 }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "one");
  await waitFor(
    () => Promise.resolve(s.session().cost === 0.25),
    5_000,
    "first cost",
  );
  await stream.sendStream(s.cardId, s.sessionId, "two");
  await waitFor(
    () => Promise.resolve(s.session().cost === 0.75),
    5_000,
    "second cost",
  );
  assert.equal(s.status().contextMax, 1000000);
  assert.equal(s.session().contextMax, 1000000);
});

void test("a resumed process counts cost from the session's recorded cost", async () => {
  const s = await streamCard(
    "cost-resume",
    [[{ type: "result", cost: 0.25 }]],
    false,
    1,
  );
  await store.startClaudeSession(
    s.cardId,
    s.sessionId,
    "claude-sid-cost",
    new Date().toISOString(),
  );
  await store.addSessionCost(s.cardId, s.sessionId, 1);
  stream.setStreamLauncher(() => Promise.resolve(s.launch()));
  await stream.sendStream(s.cardId, s.sessionId, "again");
  await s.state("idle");
  await waitFor(
    () => Promise.resolve(s.session().cost === 1.25),
    5_000,
    `resumed cost, got ${String(s.session().cost)}`,
  );
  await stream.stopStream(s.sessionId);
});

void test("a send while the session is being stopped is refused, not lost", async () => {
  const s = await streamCard("stopping", [[{ type: "text", text: "hi" }]]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hello");
  await s.state("idle");
  const stopping = stream.stopStream(s.sessionId);
  assert.equal(stream.streamBusy(s.sessionId), true);
  await assert.rejects(stream.sendStream(s.cardId, s.sessionId, "late"), {
    name: "ConflictError",
    message: "session-busy",
  });
  await stopping;
  assert.equal(stream.streamBusy(s.sessionId), false);
});

const OPUS = {
  value: "default",
  resolvedModel: "claude-opus-5-5",
  displayName: "Default",
  supportedEffortLevels: ["low", "high"],
};

void test("the model list is kept for the account the launch names, not the account the record names", async () => {
  const s = await streamCard(
    "model-account",
    [[{ type: "text", text: "hi" }]],
    false,
    0,
    {
      models: [{ value: "claude-sonnet-5-5", displayName: "Sonnet 5.5" }],
    },
  );
  await store.setSessionAccount(s.cardId, s.sessionId, "record-account");
  assert.equal(stream.accountModelList("launch-account"), undefined);
  await stream.startStream(
    s.cardId,
    s.sessionId,
    { ...s.launch(), accountId: "launch-account" },
    "hello",
  );
  await waitFor(
    () => Promise.resolve(stream.streamModelState(s.sessionId)?.models != null),
    5_000,
    "model list",
  );
  assert.equal(stream.streamOwnsLogin("launch-account"), true);
  assert.equal(stream.streamOwnsLogin("record-account"), false);
  assert.deepEqual(stream.accountModelList("launch-account"), [
    { value: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: [] },
  ]);
  assert.equal(stream.accountModelList("record-account"), undefined);
  await stream.stopStream(s.sessionId);
  assert.equal(stream.streamOwnsLogin("launch-account"), false);
  assert.equal(stream.accountModelList("launch-account")?.length, 1);
});

void test("the child's model list and model are kept, and a choice goes out as set_model and an /effort turn", async () => {
  const s = await streamCard(
    "model",
    [[{ type: "text", text: "hi" }], [{ type: "wait" }], []],
    false,
    0,
    {
      models: [
        OPUS,
        { ...OPUS, value: "opus", displayName: "Opus 5.5" },
        { value: "claude-sonnet-5-5", displayName: "Sonnet 5.5" },
      ],
    },
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hello");
  await s.state("idle");
  assert.deepEqual(stream.streamModelState(s.sessionId), {
    models: [
      { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"] },
      { value: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: [] },
    ],
    model: "fake-model",
    effort: null,
  });
  await stream.sendStream(s.cardId, s.sessionId, "long one");
  await s.state("working");
  await assert.rejects(
    stream.setStreamModel(s.cardId, s.sessionId, {
      model: "claude-sonnet-5-5",
    }),
    { name: "ConflictError", message: "turn-running" },
  );
  assert.equal(await stream.interruptStream(s.cardId, s.sessionId), true);
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  await stream.setStreamModel(s.cardId, s.sessionId, {
    model: "claude-sonnet-5-5",
    effort: "high",
  });
  assert.equal(s.status().turn, "running", "the /effort turn runs");
  await s.state("idle");
  const setModel = s.stdin().find((f) => f.request?.subtype === "set_model") as
    | { request?: { model?: string } }
    | undefined;
  assert.equal(setModel?.request?.model, "claude-sonnet-5-5");
  assert.deepEqual(s.stdin().at(-1)?.message, {
    role: "user",
    content: "/effort high",
  });
  assert.deepEqual(s.session().modelChoice, {
    model: "claude-sonnet-5-5",
    effort: "high",
  });
  assert.equal(
    stream.streamModelState(s.sessionId)?.model,
    "claude-sonnet-5-5",
  );
  assert.equal(stream.streamModelState(s.sessionId)?.effort, "high");
  await stream.stopStream(s.sessionId);
});

void test("a refused set_model keeps the old model, sets a notice and persists no model", async () => {
  const s = await streamCard(
    "model-refused",
    [[{ type: "text", text: "hi" }], []],
    false,
    0,
    {
      setModelError: "unknown model",
    },
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hello");
  await s.state("idle");
  await stream.setStreamModel(s.cardId, s.sessionId, {
    model: "claude-sonnet-5-5",
  });
  assert.equal(stream.streamModelState(s.sessionId)?.model, "fake-model");
  await waitFor(
    () => Promise.resolve(s.status().notice !== null),
    5_000,
    "model notice",
  );
  assert.match(s.status().notice ?? "", /claude-sonnet-5-5.*unknown model/);
  assert.equal(stream.streamModelState(s.sessionId)?.model, "fake-model");
  assert.equal(s.session().modelChoice?.model, undefined);
  await stream.stopStream(s.sessionId);
});

void test("the held queue refuses a message past 20 MiB of held content", async () => {
  const s = await streamCard("held-bytes", [[{ type: "wait" }]]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  await s.state("working");
  const big = "x".repeat(11 * 1024 * 1024);
  assert.equal(await stream.sendStream(s.cardId, s.sessionId, big), "queued");
  await assert.rejects(stream.sendStream(s.cardId, s.sessionId, big), {
    name: "ConflictError",
    message: "queue-full",
  });
  assert.equal(s.status().queued, 1);
  await stream.stopStream(s.sessionId);
});

void test("a choice with no child is persisted and seeds the next child's model and effort", async () => {
  const s = await streamCard("model-cold", [[]]);
  await stream.setStreamModel(s.cardId, s.sessionId, { effort: "low" });
  await stream.setStreamModel(s.cardId, s.sessionId, { model: "claude-x" });
  assert.deepEqual(s.session().modelChoice, {
    effort: "low",
    model: "claude-x",
  });
  assert.equal(stream.streamModelState(s.sessionId), undefined);
  assert.equal(s.stdin().length, 0, "no child was started");
  await assert.rejects(
    stream.setStreamModel(s.cardId, "no-such", { effort: "low" }),
    { name: "NotFoundError", message: "unknown-session" },
  );
  stream.setStreamLauncher(() => Promise.resolve(s.launch()));
  await stream.sendStream(s.cardId, s.sessionId, "go");
  assert.deepEqual(stream.streamModelState(s.sessionId), {
    models: null,
    model: "claude-x",
    effort: "low",
  });
  await s.state("idle");
  await stream.stopStream(s.sessionId);
});

void test("a content-block message is written as blocks and the held queue refuses past 10", async () => {
  const s = await streamCard("blocks", [[{ type: "wait" }]]);
  const content = [
    { type: "text" as const, text: "see" },
    {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png",
        data: "iVBO",
      },
    },
  ];
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  await s.state("working");
  for (let i = 0; i < 10; i++) {
    assert.equal(
      await stream.sendStream(s.cardId, s.sessionId, content),
      "queued",
    );
  }
  await assert.rejects(stream.sendStream(s.cardId, s.sessionId, "eleventh"), {
    name: "ConflictError",
    message: "queue-full",
  });
  assert.equal(s.status().queued, 10);
  await stream.stopStream(s.sessionId);

  const t = await streamCard("blocks-sent", [[], []]);
  await stream.startStream(t.cardId, t.sessionId, t.launch(), "first");
  await t.state("idle");
  assert.equal(await stream.sendStream(t.cardId, t.sessionId, content), "sent");
  await waitFor(
    () =>
      Promise.resolve(t.stdin().filter((f) => f.type === "user").length === 2),
    5_000,
    "second message written",
  );
  assert.deepEqual(t.stdin().filter((f) => f.type === "user")[1]?.message, {
    role: "user",
    content,
  });
  await stream.stopStream(t.sessionId);
});

void test("a failed turn shows Claude's reason as a notice", async () => {
  const s = await streamCard("autherr", [
    [
      {
        type: "result",
        subtype: "success",
        error: true,
        text: "Not logged in · Please run /login",
      },
    ],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hi");
  await s.state("api_error");
  assert.equal(
    s.status().notice,
    "Claude could not answer: Not logged in · Please run /login.",
  );
  await stream.stopStream(s.sessionId);
});

void test("a stop drops the held messages with a notice and keeps their text; a stop with a reason drops the running message too", async () => {
  const s = await streamCard("stop-held", [
    [{ type: "wait" }],
    [{ type: "wait" }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  await s.state("working");
  const blocks = [
    { type: "text" as const, text: "see" },
    {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png",
        data: "iVBO",
      },
    },
  ];
  await stream.sendStream(s.cardId, s.sessionId, blocks);
  await stream.sendStream(s.cardId, s.sessionId, "two");
  await stream.stopStream(s.sessionId);
  assert.equal(
    s.status().notice,
    "2 queued messages were not sent: the session stopped.",
  );
  assert.equal(store.messageQueue().unsentText(s.sessionId), "see\n\ntwo");

  assert.equal(s.status().unsent, null);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "running one");
  assert.equal(s.status().notice, null);
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "see\n\ntwo",
    "a new start keeps it",
  );
  await stream.sendStream(s.cardId, s.sessionId, "later");
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "see\n\ntwo",
    "a legacy send keeps the visible rows",
  );
  await stream.stopStream(s.sessionId, "the spend cap was reached");
  assert.equal(
    s.status().notice,
    "2 queued messages were not sent: the spend cap was reached.",
  );
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "see\n\ntwo\n\nrunning one\n\nlater",
  );
});

for (const rejectCost of [false, true]) {
  const outcome = rejectCost ? "rejects" : "resolves";
  void test(`a budget stop waits until the cost write ${outcome}`, async (t) => {
    const s = await streamCard(`budget-${outcome}`, [
      [{ type: "result", subtype: "error_max_budget_usd", cost: 1 }],
    ]);
    const events: string[] = [];
    stream.setStreamOwner("budget", {
      find: () => undefined,
      isStarting: () => false,
      launch: () => Promise.resolve(s.launch()),
      setContextMax: () => Promise.resolve(),
      setModelChoice: () => Promise.resolve(),
      setState: () => Promise.resolve(),
      addCost: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        events.push(outcome);
        if (rejectCost) throw new Error("cost unavailable");
      },
      budgetEnded: () => {
        events.push("budget");
        return Promise.resolve();
      },
    });
    const key = `budget:${s.sessionId}`;
    t.after(() => stream.stopStream(key));
    await stream.startStream(s.cardId, key, s.launch(), "go");
    await waitFor(
      () => Promise.resolve(events.length >= 2),
      5000,
      "cost and budget stop",
    );
    assert.deepEqual(events, [outcome, "budget"]);
  });
}

void test("a budget end drops the held messages for the spend cap, the text stays in storage, and a crash keeps the held text", async () => {
  const ask = { type: "ask", tool: "Bash", input: { command: "ls" } };
  const s = await streamCard("budget-held", [
    [ask, { type: "result", subtype: "error_max_budget_usd", cost: 1 }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await s.state("permission_prompt");
  await stream.sendStream(s.cardId, s.sessionId, "held");
  const [request] = s.status().requests;
  await stream.answerStream(s.cardId, s.sessionId, request.id, {
    choice: "allow_once",
  });
  await waitFor(
    () => Promise.resolve(s.status().turn === "idle"),
    5_000,
    "turn idle",
  );
  assert.equal(
    s.status().notice,
    "Claude stopped at the spend cap. 1 queued message was not sent: the spend cap was reached.",
  );
  assert.equal(store.messageQueue().unsentText(s.sessionId), "held");
  await stream.stopStream(s.sessionId);
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "held",
    "a stop with nothing held keeps it",
  );
  await stream.sendStream(s.cardId, s.sessionId, "Continue", true);
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "held",
    "a message Dispatch sends keeps it",
  );
  await stream.stopStream(s.sessionId);
  await stream.sendStream(s.cardId, s.sessionId, "mine");
  assert.equal(
    store.messageQueue().unsentText(s.sessionId),
    "held",
    "a legacy send keeps it",
  );

  const c = await streamCard("crash-held", [[ask, { type: "crash", code: 3 }]]);
  await stream.startStream(c.cardId, c.sessionId, c.launch(), "go");
  await c.state("permission_prompt");
  await stream.sendStream(c.cardId, c.sessionId, "kept");
  const [open] = c.status().requests;
  await stream.answerStream(c.cardId, c.sessionId, open.id, {
    choice: "allow_once",
  });
  await waitFor(() => Promise.resolve(!c.status().alive), 5_000, "child gone");
  assert.match(
    c.status().notice ?? "",
    /code 3.*1 queued message was not sent/,
  );
  assert.equal(store.messageQueue().unsentText(c.sessionId), "kept");
});

const { assertRule } = await import("../../test-support/in-progress-rule.js");

async function startedInProgress(title: string, turns: unknown[][]) {
  const s = await streamCard(title, turns);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "start the work");
  assert.equal(store.getCard(s.cardId)?.column, "in_progress", "setup");
  assert.equal(s.status().alive, true, "setup");
  return s;
}

void test("a running turn of a stream card keeps the card in In progress", async () => {
  const s = await startedInProgress("rule-running", [[{ type: "wait" }]]);
  try {
    await s.state("working");
    assert.equal(s.status().turn, "running");
    assertRule(s.cardId, true);
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("a user stop of a stream turn takes the card out of In progress", async () => {
  const s = await startedInProgress("rule-interrupt", [[{ type: "wait" }]]);
  try {
    await s.state("working");
    assert.equal(await stream.interruptStream(s.cardId, s.sessionId), true);
    await s.state("idle");
    assert.equal(s.status().turn, "idle");
    assertRule(s.cardId, false);
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("an open permission request of a stream card takes the card out of In progress", async () => {
  const s = await startedInProgress("rule-permission", [
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
  ]);
  try {
    await s.state("permission_prompt");
    assert.equal(s.status().requests[0]?.kind, "permission");
    assertRule(s.cardId, false);
    await stream.interruptStreamTurn(s.cardId, s.sessionId);
    await s.state("idle");
    assertRule(s.cardId, false);
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test(
  "a claude that exits in a stream turn takes the card out of In progress",
  { todo: "the exit of a stream process writes the session state only" },
  async () => {
    const s = await startedInProgress("rule-exit", [
      [{ type: "crash", code: 3 }],
    ]);
    await s.state("idle");
    assert.equal(s.status().alive, false);
    assert.match(s.status().notice ?? "", /code 3/);
    assertRule(s.cardId, false);
  },
);

void test(
  "an API error that ends a stream turn takes the card out of In progress",
  { todo: "a stream error result writes the session state only" },
  async () => {
    const s = await startedInProgress("rule-api-error", [
      [{ type: "result", error: true, text: "API Error: overloaded" }],
    ]);
    try {
      await s.state("api_error");
      assertRule(s.cardId, false);
    } finally {
      await stream.stopStream(s.sessionId);
    }
  },
);

void test(
  "a usage limit on a stream card with no automatic resume takes the card out of In progress",
  { todo: "a stream usage limit writes the session state only" },
  async () => {
    const s = await startedInProgress("rule-limit", [
      [
        { type: "rate_limit", status: "rejected" },
        { type: "result", error: true },
      ],
    ]);
    try {
      await waitFor(
        () => Promise.resolve(s.status().turn === "idle"),
        5_000,
        "turn end",
      );
      await s.state("usage_limit_wait");
      assertRule(s.cardId, false);
    } finally {
      await stream.stopStream(s.sessionId);
    }
  },
);

const { applyHookEvent } = await import("./hook-events.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const noticed: (string | null | undefined)[] = [];
store.on("activity", (e: { type: string; cardId?: string | null }) => {
  if (e.type === "status_needs_input") noticed.push(e.cardId);
});
const notices = (cardId: string) =>
  noticed.filter((id) => id === cardId).length;
const column = (cardId: string, want: string) =>
  waitFor(
    () => Promise.resolve(store.getCard(cardId)?.column === want),
    5_000,
    `column ${want}`,
  );
const RM = { type: "ask", tool: "Bash", input: { command: "rm x" } };

void test("a permission request of a card chat moves the card to Needs input once, and the answer moves it back", async () => {
  setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
  const s = await streamCard("perm-card", [
    [RM, { type: "wait", ms: 300 }, RM],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await column(s.cardId, "needs_input");
  assert.equal(
    store.getCard(s.cardId)?.statusReason,
    "waiting on permission for Bash",
  );
  await applyHookEvent(s.cardId, s.sessionId, {
    hook_event_name: "PermissionRequest",
    tool_name: "Bash",
    tool_input: RM.input,
  });
  assert.equal(notices(s.cardId), 1);

  const first = s.status().requests[0].id;
  const answers = await Promise.allSettled([
    stream.answerStream(s.cardId, s.sessionId, first, { choice: "allow_once" }),
    stream.answerStream(s.cardId, s.sessionId, first, { choice: "deny" }),
  ]);
  assert.deepEqual(
    answers.map((a) => a.status),
    ["fulfilled", "rejected"],
  );
  await column(s.cardId, "in_progress");

  await column(s.cardId, "needs_input");
  assert.equal(notices(s.cardId), 2);
  await stream.answerStream(s.cardId, s.sessionId, s.status().requests[0].id, {
    choice: "deny",
  });
  await s.state("idle");
  await column(s.cardId, "in_progress");
});

void test("a card chat whose process exits with a permission open leaves Needs input", async () => {
  const s = await streamCard("perm-exit", [[RM]]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await column(s.cardId, "needs_input");
  const pid = s
    .entries()
    .map((e) => (e as { pid?: number }).pid)
    .find((p) => p !== undefined);
  process.kill(pid!, "SIGKILL");
  await s.state("idle");
  await column(s.cardId, "in_progress");
});

void test("a card chat that is stopped with a permission open leaves Needs input", async () => {
  const s = await streamCard("perm-stop", [[RM]]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await column(s.cardId, "needs_input");
  await stream.stopStream(s.sessionId);
  await column(s.cardId, "in_progress");
});

async function prepareReview(number: number) {
  const review = await import("./pr-review-session.js");
  const records = await import("../../store/review.store.js");
  const id = "acme__api__" + number;
  const key = "review:" + id;
  const headSha = "a".repeat(40);
  const cwd = fs.mkdtempSync(path.join(env.root, "review-"));
  await records.writeReviewSession({
    id,
    owner: "acme",
    repo: "api",
    number,
    author: "dev",
    isMine: false,
    repoPath: cwd,
    worktreePath: cwd,
    runtime: "stream",
    state: "live",
    latestHeadSha: headSha,
    runs: [],
    posts: [],
  });
  await records.createReviewRun(id, {
    id: "run-123abc",
    headSha,
    playbook: "review",
    model: "fake-model",
    effort: "high",
    capUsd: 0.2,
    status: "running",
    startedAt: new Date().toISOString(),
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: path.join(cwd, "findings.json"),
    findings: [],
    dismissed: [],
    edits: {},
  });
  await review.getReview(id);
  return { review, records, id, key, cwd };
}

void test("a review result without a total saves the window and leaves the cap stop to count provisional usage", async (t) => {
  const { review, records, id, key, cwd } = await prepareReview(92);
  const scenario = path.join(cwd, "scenario.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({
      turns: [
        [
          {
            type: "message",
            usage: { input_tokens: 10000, output_tokens: 4000 },
          },
          {
            type: "wait",
            omitCost: true,
            modelUsage: { "fake-model": { contextWindow: 200000 } },
          },
        ],
      ],
    }),
  );
  const previous = review.prReviewTools.capStopWaitMs;
  review.prReviewTools.capStopWaitMs = 750;
  t.after(() => {
    review.prReviewTools.capStopWaitMs = previous;
  });
  const cost = t.mock.method(review.reviewStreamPort, "addCost");
  await stream.startStream(
    id,
    key,
    {
      accountId: "sandbox-account",
      argv: fakeStreamArgv(script),
      env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
      cwd,
    },
    "review",
  );
  assert.equal(stream.streamOwnsLogin("sandbox-account"), false);
  await waitFor(
    async () => (await records.readReviewSession(id))?.contextMax === 200000,
    3000,
    "window saved",
  );
  assert.equal(cost.mock.callCount(), 0);
  assert.equal((await records.readReviewSession(id))?.costCountedAt, undefined);
  await waitFor(
    async () =>
      (await records.readReviewSession(id))?.runs[0].status === "capped",
    4000,
    "cap stop counted the turn",
  );
  const saved = await records.readReviewSession(id);
  assert.equal(saved?.cost, undefined);
  assert.ok(Math.abs((saved?.runs[0].costUsd ?? 0) - 0.3) < 1e-9);
});

const conv = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function clearCard(title: string, turns: unknown[][], n: number) {
  const projectsDir = projectsDirOf(CLAUDE_HOME_DIR, fs.realpathSync(env.root));
  const s = await streamCard(title, turns, false, 0, {
    projectsDir,
    sessionId: conv(n),
    clearIds: [conv(n + 1), conv(n + 2)],
  });
  const resumed: (string | undefined)[] = [];
  stream.setStreamLauncher((_cardId, _sessionId, resumeId) => {
    resumed.push(resumeId);
    return Promise.resolve(s.launch(resumeId ? ["--resume", resumeId] : []));
  });
  const said = () =>
    s
      .stdin()
      .filter((f) => f.type === "user")
      .map((f) => f.message as { content: string })
      .map((m) => m.content);
  const page = async () =>
    (await transcriptPage(store.getCard(s.cardId)!, { limit: 100 })).events.map(
      (e) => ("text" in e ? `${e.type}:${e.text}` : e.type),
    );
  return { ...s, said, page, resumed, projectsDir };
}

const TEXT = (text: string) => [{ type: "text", text }];

void test("two clears give a chain of three files: the card follows the newest id and shows every message in order", async () => {
  const s = await clearCard(
    "clear-twice",
    [TEXT("one back"), TEXT("two back"), TEXT("three back")],
    100,
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "one");
  await store.setTranscriptPath(
    s.cardId,
    s.sessionId,
    path.join(s.projectsDir, `${conv(100)}.jsonl`),
  );
  for (const text of ["/clear", "two", "/clear", "three"]) {
    await s.state("idle");
    await waitFor(
      () => Promise.resolve(!stream.streamBusy(s.sessionId)),
      5_000,
      "turn end",
    );
    assert.equal(await stream.sendStream(s.cardId, s.sessionId, text), "sent");
  }
  await waitFor(
    async () => (await s.page()).includes("assistant:three back"),
    5_000,
    "last answer in the transcript",
  );
  assert.equal(s.session().claudeSessionId, conv(102));
  assert.equal(s.session().state, "idle");
  assert.deepEqual(await s.page(), [
    "user:one",
    "assistant:one back",
    "context_cleared",
    "user:/clear",
    "notice:",
    "user:two",
    "assistant:two back",
    "context_cleared",
    "user:/clear",
    "notice:",
    "user:three",
    "assistant:three back",
  ]);
  await stream.stopStream(s.sessionId);
});

void test("a clear sent during a turn and around queued messages runs after the turn in typing order", async () => {
  const s = await clearCard(
    "clear-held",
    [
      [{ type: "wait", ms: 300 }, ...TEXT("first back")],
      TEXT("q1 back"),
      TEXT("q2 back"),
    ],
    200,
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  await s.state("working");
  for (const text of ["q1", "/clear", "q2"])
    assert.equal(
      await stream.sendStream(s.cardId, s.sessionId, text),
      "queued",
    );
  assert.equal(s.status().queued, 3);
  await waitFor(
    async () => (await s.page()).includes("assistant:q2 back"),
    5_000,
    "the last queued answer",
  );
  await s.state("idle");
  assert.deepEqual(s.said(), ["first", "q1", "/clear", "q2"]);
  assert.equal(s.session().claudeSessionId, conv(201));
  assert.deepEqual(await s.page(), [
    "user:first",
    "assistant:first back",
    "user:q1",
    "assistant:q1 back",
    "context_cleared",
    "user:/clear",
    "notice:",
    "user:q2",
    "assistant:q2 back",
  ]);
  await stream.stopStream(s.sessionId);
});

void test("a restart right after a clear resumes the new conversation and the card is idle", async () => {
  const s = await clearCard("clear-restart", [TEXT("back")], 300);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hi");
  await s.state("idle");
  await waitFor(
    () => Promise.resolve(!stream.streamBusy(s.sessionId)),
    5_000,
    "turn end",
  );
  await stream.sendStream(s.cardId, s.sessionId, "/clear");
  await waitFor(
    () =>
      Promise.resolve(
        s.session().claudeSessionId === conv(301) &&
          !stream.streamBusy(s.sessionId),
      ),
    5_000,
    "the clear result",
  );
  await s.state("idle");
  await stream.stopStream(s.sessionId);
  await stream.sendStream(s.cardId, s.sessionId, "again");
  await waitFor(
    async () =>
      (await s.page()).at(-1) === "assistant:back" &&
      (await s.page()).includes("user:again"),
    5_000,
    "the answer after the restart",
  );
  assert.deepEqual(s.resumed, [conv(301)]);
  assert.equal(s.session().claudeSessionId, conv(301));
  assert.deepEqual((await s.page()).slice(-3), [
    "notice:",
    "user:again",
    "assistant:back",
  ]);
  assert.equal((await s.page())[0], "user:hi");
  await stream.stopStream(s.sessionId);
});

void test("a stream turn publishes live activity under the transcript key and clears it on exit", async () => {
  const { subscribeActivity } =
    await import("../../shared/session-activity.js");
  const ev = (event: unknown, ms = 40) => ({
    type: "raw",
    ms,
    frame: { type: "stream_event", event },
  });
  const start = (index: number, content_block: unknown) =>
    ev({ type: "content_block_start", index, content_block });
  const s = await streamCard("live-activity", [
    [
      start(0, { type: "thinking", thinking: "" }),
      ev({ type: "message_delta", usage: { output_tokens: 4700 } }),
      start(1, { type: "server_tool_use", id: "srv_1", name: "advisor" }),
      start(2, { type: "advisor_tool_result" }),
      start(3, { type: "tool_use", id: "tu_1", name: "Bash", input: {} }),
      ev({
        type: "content_block_delta",
        index: 3,
        delta: { type: "input_json_delta", partial_json: '{"command":"ls' },
      }),
      ev({
        type: "content_block_delta",
        index: 3,
        delta: { type: "input_json_delta", partial_json: ' -1"}' },
      }),
      ev({ type: "content_block_stop", index: 3 }),
      {
        type: "raw",
        ms: 40,
        frame: {
          type: "user",
          message: {
            content: [
              { type: "tool_result", tool_use_id: "tu_1", is_error: true },
            ],
          },
        },
      },
      { type: "crash", code: 2 },
    ],
  ]);
  const seen: string[] = [];
  const off = subscribeActivity(s.cardId, (a) =>
    seen.push(
      a.items.length === 0
        ? "cleared"
        : a.items
            .map(
              (i) =>
                `${i.kind}:${i.label}${i.detail ? ` (${i.detail})` : ""}${i.thinking ? " thinking" : ""}`,
            )
            .join(" | "),
    ),
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await waitFor(
    () => Promise.resolve(seen.at(-1) === "cleared"),
    5_000,
    "activity cleared",
  );
  off();
  assert.deepEqual(seen, [
    "status:Working",
    "status:Working thinking",
    "status:Working (4.7k tokens) thinking",
    "status:Working (4.7k tokens) | model:Advising",
    "status:Working (4.7k tokens)",
    "status:Working (4.7k tokens) | tool:Bash",
    "status:Working (4.7k tokens) | tool:Bash · ls -1",
    "status:Working (4.7k tokens)",
    "cleared",
  ]);
});

void test("a sibling stream cannot replace or clear the active session's activity", async () => {
  const { publishActiveActivity, subscribeActivity } =
    await import("../../shared/session-activity.js");
  const s = await streamCard("sibling-activity", [
    [
      {
        type: "raw",
        frame: {
          type: "stream_event",
          event: { type: "message_delta", usage: { output_tokens: 4700 } },
        },
      },
    ],
  ]);
  const active = await store.reserveNewSession(s.cardId, "active");
  assert.ok(active);
  await store.completeStart(s.cardId, active.sessionId, {
    workspacePath: env.root,
    branch: active.sessionName,
  });
  await store.setSessionRuntime(s.cardId, active.sessionId, "stream");
  const activeId = store.getCard(s.cardId)?.activeSessionId;
  assert.equal(activeId, active.sessionId);
  const seen: string[] = [];
  const off = subscribeActivity(s.cardId, ({ items }) => {
    seen.push(items[0]?.detail ?? items[0]?.label ?? "cleared");
  });
  try {
    publishActiveActivity(s.cardId, active.sessionId, activeId, {
      items: [{ kind: "status", label: "Working", detail: "1k tokens" }],
      at: new Date().toISOString(),
    });
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
    await s.state("idle");
  } finally {
    await stream.stopStream(s.sessionId);
    off();
    publishActiveActivity(s.cardId, active.sessionId, activeId, null);
  }
  assert.deepEqual(seen, ["1k tokens"]);
});

void test("a permission uses the session account label and rejects an unoffered approval", async () => {
  const { upsertAccount, setAccountLabel } =
    await import("./claude-accounts.js");
  const id = "55555555-5555-4555-8555-555555555555";
  const at = "2026-12-01T00:00:00.000Z";
  await upsertAccount({
    id,
    email: "work@example.com",
    orgId: "org",
    orgName: "Team",
    subscriptionType: "pro",
    createdAt: at,
    lastLoginAt: at,
  });
  await setAccountLabel(id, "Work");
  const s = await streamCard("permission-account", [[RM]]);
  await store.setSessionAccount(s.cardId, s.sessionId, id);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "list");
  try {
    await s.state("permission_prompt");
    const [request] = s.status().requests;
    await assert.rejects(
      stream.answerStream(s.cardId, s.sessionId, request.id, {
        choice: "allow_session",
      }),
      { name: "ConflictError", message: "invalid-answer" },
    );
    assert.equal(s.status().requests[0]?.account, "Work");
    assert.equal(
      s.stdin().some((f) => f.type === "control_response"),
      false,
    );
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("the first permission view never exposes an unregistered account id", async () => {
  const s = await streamCard("unknown-account", [[RM]]);
  const accountId = "77777777-7777-4777-8777-777777777777";
  await stream.startStream(
    s.cardId,
    s.sessionId,
    { ...s.launch(), accountId },
    "list",
  );
  try {
    await s.state("permission_prompt");
    assert.equal(s.status().requests[0]?.account, "Unknown account");
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

for (const startupError of [
  "",
  "first line: private input\nDenied sk-secret\n  \n",
  "no ".repeat(60),
]) {
  void test(`exit before stdout reports the code and reason (${startupError.length} chars)`, async (t) => {
    const s = await streamCard("early-exit", [], false, 0, { startupError });
    await store.setSessionModelChoice(s.cardId, s.sessionId, {
      model: "claude-x",
    });
    const warnings: string[] = [];
    t.mock.method(console, "warn", (line: string) => warnings.push(line));
    await stream.startStream(
      s.cardId,
      s.sessionId,
      { ...s.launch(), accountId: "12345678-private" },
      "private input",
    );
    await waitFor(() => Promise.resolve(!s.status().alive), 5000, "early exit");
    const reason = startupError.startsWith("first")
      ? "Denied <token>"
      : startupError.slice(0, 160);
    assert.ok(
      s
        .status()
        .notice?.startsWith(
          `Claude exited (code 1)${reason ? ": " + reason : ""}.`,
        ),
    );
    const logs = warnings.filter((line) => line.includes("code=1"));
    assert.equal(logs.length, 1);
    assert.match(
      logs[0],
      /signal=null model=claude-x account=12345678 ms=\d+ beforeFirstFrame=true/,
    );
    assert.doesNotMatch(logs[0], /private|sk-secret|[\r\n]/);
    if (startupError.startsWith("first"))
      assert.ok(logs[0].includes("first line: <message> | Denied <token>"));
  });
}

void test("a fresh main response after a result runs without a send and late frames stay idle", async () => {
  const { subscribeActivity } =
    await import("../../shared/session-activity.js");
  const raw = (frame: unknown) => ({ type: "raw", frame });
  const event = (event: unknown, parent_tool_use_id: string | null = null) =>
    raw({ type: "stream_event", event, parent_tool_use_id });
  const start = (id: string, parent: string | null = null) =>
    event(
      { type: "message_start", message: { id, usage: { input_tokens: 1 } } },
      parent,
    );
  const tokens = event({
    type: "message_delta",
    usage: { output_tokens: 4700 },
  });
  const tool = event({
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", name: "Read", id: "t", input: {} },
  });
  const end = raw({ type: "result", subtype: "success" });
  const s = await streamCard("self-start", [
    [
      start("first"),
      end,
      start("child", "task"),
      tokens,
      tool,
      start("first"),
      tokens,
      start("next"),
      tool,
      tokens,
      end,
      start("next"),
      tokens,
      tool,
      raw({ type: "system", subtype: "init", model: "finished" }),
      { type: "wait" },
    ],
  ]);
  const seen: string[] = [];
  const off = subscribeActivity(s.cardId, (a) => {
    if (a.items.some((i) => i.kind === "tool"))
      assert.equal(s.status().turn, "running");
    seen.push(a.items.map((i) => i.detail ?? i.label).join(" "));
  });
  try {
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
    await waitFor(
      () =>
        Promise.resolve(
          stream.streamModelState(s.sessionId)?.model === "finished",
        ),
      5000,
      "frames read",
    );
    assert.equal(s.status().turn, "idle");
    assert.deepEqual(
      seen.filter((line) => line.includes("tokens")),
      ["4.7k tokens Read"],
    );
    assert.equal(seen.at(-1), "");
  } finally {
    off();
    await stream.stopStream(s.sessionId);
  }
});

void test("an interrupted response cannot restart from its trailing usage", async () => {
  const { subscribeActivity, subscribeChat } =
    await import("../../shared/session-activity.js");
  const event = (event: unknown) => ({
    type: "raw",
    frame: { type: "stream_event", event },
  });
  const start = event({
    type: "message_start",
    message: { id: "interrupted" },
  });
  const answer = (text: string) =>
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    });
  const s = await streamCard("late-interrupt", [
    [
      start,
      answer("part"),
      answer("ial"),
      event({ type: "message_delta", usage: { output_tokens: 10 } }),
      {
        type: "raw",
        frame: {
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
        },
      },
      start,
      answer("late"),
      event({ type: "message_delta", usage: { output_tokens: 90 } }),
      {
        type: "raw",
        frame: { type: "system", subtype: "init", model: "done" },
      },
      { type: "wait" },
    ],
  ]);
  let partial: string | undefined;
  const offChat = subscribeChat(s.sessionId, (d) => {
    partial = d.text;
  });
  let interrupted: Promise<boolean> | undefined;
  const off = subscribeActivity(s.cardId, (a) => {
    if (a.items[0]?.detail === "10 tokens")
      interrupted = stream.interruptStream(s.cardId, s.sessionId);
  });
  try {
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
    await waitFor(
      () =>
        Promise.resolve(stream.streamModelState(s.sessionId)?.model === "done"),
      5000,
      "trailing usage",
    );
    await waitFor(
      () => Promise.resolve(partial === "partial"),
      5000,
      "interrupted answer",
    );
    assert.equal(await interrupted, true);
    assert.equal(s.status().turn, "idle");
  } finally {
    offChat();
    off();
    await stream.stopStream(s.sessionId);
  }
});

void test("an automatic turn preserves an unread error until the next send", async () => {
  const s = await streamCard("unread-notice", [
    [
      {
        type: "raw",
        frame: {
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
          result: "First failure",
        },
      },
      {
        type: "raw",
        frame: {
          type: "stream_event",
          event: { type: "message_start", message: { id: "auto" } },
        },
      },
      { type: "result", cost: 0.1 },
    ],
    [{ type: "wait" }],
  ]);
  try {
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
    await waitFor(
      () => Promise.resolve(s.session().cost === 0.1),
      5000,
      "automatic result",
    );
    assert.match(s.status().notice ?? "", /First failure/);
    await stream.sendStream(s.cardId, s.sessionId, "continue");
    assert.equal(s.status().notice, null);
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("each explicit effort starts a turn and a plain send writes only its message", async () => {
  const s = await streamCard("repeat-effort", [[], [], [], []]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "hello");
  try {
    await s.state("idle");
    const start = s.stdin().length;
    for (let i = 0; i < 2; i++) {
      await stream.setStreamModel(s.cardId, s.sessionId, { effort: "high" });
      await s.state("idle");
    }
    await stream.sendStream(s.cardId, s.sessionId, "plain");
    await s.state("idle");
    assert.deepEqual(
      s
        .stdin()
        .slice(start)
        .map((frame) => frame.message),
      [
        { role: "user", content: "/effort high" },
        { role: "user", content: "/effort high" },
        { role: "user", content: "plain" },
      ],
    );
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("choosing the model shown by streamModelState writes no model control", async () => {
  const s = await streamCard("shown-model", [
    [
      {
        type: "raw",
        frame: { type: "system", subtype: "init", model: "reported" },
      },
    ],
    [],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  try {
    await s.state("idle");
    const model = stream.streamModelState(s.sessionId)?.model;
    assert.equal(model, "reported");
    await stream.setStreamModel(s.cardId, s.sessionId, { model });
    await stream.sendStream(s.cardId, s.sessionId, "next");
    await s.state("idle");
    assert.equal(
      s.stdin().filter((f) => f.request?.subtype === "set_model").length,
      0,
    );
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

function approvalRequest(requestId: string) {
  return {
    type: "raw",
    frame: {
      type: "control_request",
      request_id: requestId,
      request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
    },
  };
}

void test("control_cancel_request drops the permission and restores working", async (t) => {
  const s = await streamCard("cancel-request", [
    [
      approvalRequest("pending"),
      {
        type: "raw",
        frame: { type: "control_cancel_request", request_id: "pending" },
      },
      { type: "wait" },
    ],
  ]);
  const states = t.mock.method(store, "setSessionStateIfSession");
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  try {
    const writes = () =>
      states.mock.calls
        .filter(({ arguments: args }) => args[1] === s.sessionId)
        .map(({ arguments: args }) => args[2]);
    await waitFor(
      () =>
        Promise.resolve(
          writes().includes("permission_prompt") &&
            writes().at(-1) === "working",
        ),
      5000,
      "permission cancelled",
    );
    await s.state("working");
    assert.deepEqual(writes().slice(-2), ["permission_prompt", "working"]);
    assert.deepEqual(s.status().requests, []);
    assert.equal(s.status().turn, "running");
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("an approval request with an empty id sets a notice", async () => {
  const s = await streamCard("empty-request", [
    [approvalRequest(""), { type: "wait" }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  try {
    await waitFor(
      () => Promise.resolve(s.status().notice !== null),
      5000,
      "approval notice",
    );
    assert.equal(
      s.status().notice,
      "Claude sent an approval request without an id. Dispatch could not show it.",
    );
    assert.deepEqual(s.status().requests, []);
    assert.equal(s.session().state, "working");
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("a rejected rate limit sets usage_limit_wait during the running turn", async () => {
  const s = await streamCard("running-limit", [
    [{ type: "rate_limit", status: "rejected" }, { type: "wait" }],
  ]);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  try {
    await s.state("usage_limit_wait");
    assert.equal(s.status().turn, "running");
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("an /effort result releases the held message at the selected effort", async () => {
  const s = await streamCard("held-effort", [[], [RM], [{ type: "wait" }]]);
  const messages = () =>
    s
      .stdin()
      .filter((f) => f.type === "user")
      .map((f) => f.message);
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "first");
  try {
    await s.state("idle");
    await stream.setStreamModel(s.cardId, s.sessionId, { effort: "high" });
    await s.state("permission_prompt");
    assert.equal(s.status().turn, "running");
    assert.equal(
      await stream.sendStream(s.cardId, s.sessionId, "held"),
      "queued",
    );
    assert.equal(s.status().queued, 1);
    const before = [
      { role: "user", content: "first" },
      { role: "user", content: "/effort high" },
    ];
    assert.deepEqual(messages(), before);
    await stream.answerStream(
      s.cardId,
      s.sessionId,
      s.status().requests[0].id,
      { choice: "deny" },
    );
    await waitFor(
      () => Promise.resolve(messages().length === 3),
      5000,
      "held message written",
    );
    assert.deepEqual(messages(), [
      ...before,
      { role: "user", content: "held" },
    ]);
    assert.equal(s.status().queued, 0);
    assert.equal(s.status().turn, "running");
    assert.equal(stream.streamModelState(s.sessionId)?.effort, "high");
    assert.equal(s.session().modelChoice?.effort, "high");
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("an automatic answer keeps its id and idle block and text frames change nothing", async () => {
  const { subscribeActivity, subscribeChat } =
    await import("../../shared/session-activity.js");
  const event = (event: unknown) => ({
    type: "raw",
    frame: { type: "stream_event", event },
  });
  const end = { type: "raw", frame: { type: "result", subtype: "success" } };
  const s = await streamCard("idle-frames", [
    [
      end,
      { type: "message", id: "automatic", text: "reply" },
      end,
      event({
        type: "content_block_start",
        index: 1,
        content_block: {
          type: "tool_use",
          name: "Read",
          id: "late",
          input: {},
        },
      }),
      event({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "late" },
      }),
      {
        type: "raw",
        frame: { type: "system", subtype: "init", model: "done" },
      },
      { type: "wait" },
    ],
  ]);
  const answers: string[][] = [];
  const idleActivity: string[] = [];
  const offChat = subscribeChat(s.sessionId, ({ id, text }) =>
    answers.push([id, text]),
  );
  const off = subscribeActivity(s.cardId, ({ items }) => {
    if (s.status().turn === "idle")
      idleActivity.push(...items.map((item) => item.label));
  });
  try {
    await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
    await waitFor(
      () =>
        Promise.resolve(stream.streamModelState(s.sessionId)?.model === "done"),
      5000,
      "idle frames read",
    );
    assert.equal(s.status().turn, "idle");
    assert.deepEqual(idleActivity, []);
  } finally {
    await stream.stopStream(s.sessionId);
    offChat();
    off();
  }
  assert.deepEqual(answers, [["automatic:0", "reply"]]);
});

void test("permission state sees stored requests and cancellation removes only its own request", async (t) => {
  const s = await streamCard("pending-order", [
    [
      approvalRequest("first"),
      approvalRequest("second"),
      {
        type: "raw",
        frame: { type: "control_cancel_request", request_id: "first" },
      },
      { type: "wait" },
    ],
  ]);
  const visible: string[][] = [];
  const write = store.setSessionStateIfSession.bind(store);
  t.mock.method(
    store,
    "setSessionStateIfSession",
    (...args: Parameters<typeof write>) => {
      if (args[1] === s.sessionId && args[2] === "permission_prompt")
        visible.push(s.status().requests.map((request) => request.id));
      return write(...args);
    },
  );
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  try {
    await waitFor(
      () => Promise.resolve(visible.length >= 3),
      5000,
      "remaining permission",
    );
    assert.deepEqual(visible, [["first"], ["first", "second"], ["second"]]);
    assert.equal(
      s.stdin().some((frame) => frame.type === "control_response"),
      false,
    );
  } finally {
    await stream.stopStream(s.sessionId);
  }
});

void test("a fresh main message starts one turn before its own usage is counted", async (t) => {
  const start = (id: string, parent: string | null = null) => ({
    type: "raw",
    frame: {
      type: "stream_event",
      parent_tool_use_id: parent,
      event: {
        type: "message_start",
        message: { id, usage: { input_tokens: 7 } },
      },
    },
  });
  const end = { type: "raw", frame: { type: "result", subtype: "success" } };
  const s = await streamCard("chat-usage", [
    [
      end,
      start(""),
      start("child", "task"),
      start("first"),
      start("second"),
      end,
      start("first"),
      {
        type: "raw",
        frame: { type: "system", subtype: "init", model: "done" },
      },
      { type: "wait" },
    ],
  ]);
  const key = "chat-usage:" + s.sessionId;
  const seen: string[] = [];
  stream.setStreamOwner("chat-usage", {
    find: () => undefined,
    isStarting: () => false,
    launch: () => Promise.resolve(s.launch()),
    setContextMax: () => Promise.resolve(),
    setModelChoice: () => Promise.resolve(),
    addCost: () => Promise.resolve(),
    setState: (_owner, _session, state) => {
      seen.push(state);
      return Promise.resolve();
    },
    usage: (_owner, _session, frame) => {
      seen.push(frame.from + " " + frame.messageId);
    },
  });
  t.after(() => stream.stopStream(key));
  await stream.startStream(s.cardId, key, s.launch(), "go");
  await waitFor(
    () => Promise.resolve(stream.streamModelState(key)?.model === "done"),
    5000,
    "all starts read",
  );
  assert.deepEqual(seen, [
    "working",
    "idle",
    "working",
    "start first",
    "start second",
    "idle",
  ]);
});

void test("live tokens sum only running usage deltas and reset at the next turn", async (t) => {
  const { subscribeActivity } =
    await import("../../shared/session-activity.js");
  const delta = (tokens: number) => ({
    type: "raw",
    frame: {
      type: "stream_event",
      event: { type: "message_delta", usage: { output_tokens: tokens } },
    },
  });
  const s = await streamCard("token-sum", [
    [
      { type: "message", id: "one", usage: { output_tokens: 12 } },
      delta(8),
      { type: "raw", frame: { type: "result", subtype: "success" } },
      delta(90),
      { type: "message", id: "two", usage: { output_tokens: 5 } },
      { type: "result" },
    ],
  ]);
  const seen: string[] = [];
  const off = subscribeActivity(s.cardId, ({ items }) => {
    const detail = items[0]?.detail;
    if (detail) seen.push(detail);
  });
  t.after(off);
  t.after(() => stream.stopStream(s.sessionId));
  await stream.startStream(s.cardId, s.sessionId, s.launch(), "go");
  await waitFor(
    () =>
      Promise.resolve(seen.includes("5 tokens") && s.status().turn === "idle"),
    5000,
    "second turn ended",
  );
  assert.deepEqual(seen, ["12 tokens", "20 tokens", "5 tokens"]);
});

/** Record owner calls and child writes together to check their order within one result line. */
async function resultStream(
  t: TestContext,
  onUser?: (content: string) => void,
  reviewId?: string,
) {
  const { getProvider } = await import("../../modules/providers/index.js");
  const adapter = getProvider("claude");
  const s = await streamCard("result-order", []);
  let persistedEffort: string | undefined;
  const owner = reviewId ?? s.cardId;
  const key = reviewId ? "review:" + reviewId : `result:${s.sessionId}`;
  const status = () => stream.streamStatus(owner, key);
  const calls: unknown[] = [];
  const waits: (string | null)[] = [];
  const record = (...args: unknown[]) => Promise.resolve(calls.push(args));
  let receive!: (line: string) => void;
  let exit!: (value: { code: number; signal: null }) => void;
  const exited = new Promise<{ code: number; signal: null }>((resolve) => {
    exit = resolve;
  });
  const spawn: typeof adapter.spawnStream = (_, __, line) => {
    receive = line;
    return {
      exited,
      stop() {
        exit({ code: 0, signal: null });
        return exited;
      },
      write(value) {
        const frame = JSON.parse(value) as {
          type: string;
          message?: { content: string };
        };
        if (frame.type === "user" && frame.message) {
          const text = frame.message.content;
          calls.push(["send", text, stream.streamModelState(key)?.effort]);
          onUser?.(text);
        }
      },
    };
  };
  t.mock.method(adapter, "spawnStream", spawn);
  stream.setStreamOwner("result", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => Promise.resolve(s.launch()),
    setModelChoice: (_, __, choice) => {
      persistedEffort = choice.effort;
      return Promise.resolve();
    },
    setState: (_, __, state, interrupted) =>
      record("state", state, interrupted),
    addCost: (_, __, delta, max) => record("cost", delta, max),
    setContextMax: (_, __, max) => record("context", max),
    budgetEnded: () => record("budget"),
    permissionWait: (_, __, tool) => Promise.resolve(waits.push(tool)),
    exited: (_, __, midTurn) => record("exit", midTurn),
  });
  t.after(() => stream.stopStream(key));
  await stream.startStream(owner, key, s.launch(), "first");
  calls.length = 0;
  const line = (frame: object) => receive(JSON.stringify(frame));
  return {
    key,
    persistedEffort: () => persistedEffort,
    status,
    calls,
    waits,
    line,
    send: (text: string) => stream.sendStream(owner, key, text),
    choose: (choice: { effort: "low" | "high" }) =>
      stream.setStreamModel(owner, key, choice),
    cancel: (reason?: string) => stream.interruptStream(owner, key, reason),
    result: (fields: object = {}) =>
      line({ type: "result", subtype: "success", ...fields }),
    crash: () => {
      exit({ code: 3, signal: null });
      return exited;
    },
  };
}

void test("an effort result writes cost, starts working and sends one held message at the confirmed effort", async (t) => {
  const choice: { effort: "low" | "high" } = { effort: "high" };
  const s = await resultStream(t, (text) => {
    if (text === "/effort high") choice.effort = "low";
  });
  s.result();
  await s.choose(choice);
  assert.equal(
    stream.streamModelState(s.key)?.effort,
    "low",
    "the optimistic choice differs from the command awaiting confirmation",
  );
  assert.equal(await s.send("held"), "queued");
  assert.equal(await s.send("later"), "queued");
  assert.deepEqual(s.calls.splice(0), [
    ["state", "idle", false],
    ["state", "working", false],
    ["send", "/effort high", null],
  ]);
  s.result({ total_cost_usd: 1 });
  assert.deepEqual(s.calls, [
    ["cost", 1, undefined],
    ["state", "working", false],
    ["send", "held", "high"],
  ]);
  assert.equal(s.status().queued, 1);
});

const cappedResult = { subtype: "error_max_budget_usd", is_error: true };

void test("each review cap holds waiting and arriving rows before shutdown", async (t) => {
  for (const [number, cause] of [
    [93, "usage"],
    [94, "total"],
    [95, "budget"],
  ] as const) {
    await t.test(cause, async (sub) => {
      const { review, id, key } = await prepareReview(number);
      const s = await resultStream(sub, undefined, id);
      const before = crypto.randomUUID();
      const during = crypto.randomUUID();
      let stopping!: () => void;
      const stopped = new Promise<void>((resolve) => {
        stopping = resolve;
      });
      sub.mock.method(review.prReviewTools, "stopStream", () => {
        stopping();
        return Promise.resolve();
      });
      assert.equal(
        await review.sendReviewInput(id, "waiting", [], before),
        "waiting",
      );
      if (cause === "usage")
        review.reviewStreamPort.usage?.(id, key, {
          type: "usage",
          seq: 1,
          at: "2026-12-01T00:00:00.000Z",
          sessionId: key,
          from: "message",
          messageId: "over",
          model: "claude-opus-5-5",
          usage: { output_tokens: 1000000 },
        });
      s.result(
        cause === "budget"
          ? cappedResult
          : { total_cost_usd: cause === "total" ? 1 : 0.1 },
      );
      assert.equal(
        await review.sendReviewInput(id, "during", [], during),
        "held",
      );
      await stopped;
      await stream.stopStream(key, stream.CAP_REASON);
      assert.deepEqual(s.calls, []);
      const after = crypto.randomUUID();
      assert.equal(
        await review.sendReviewInput(id, "after", [], after),
        "held",
      );
      for (const rowId of [before, during, after]) {
        const row = store.messageQueue().records?.find(rowId);
        assert.equal(row?.state, "held");
        assert.equal(row?.reason, stream.CAP_REASON);
      }
    });
  }
});

void test("a spend cap writes cost then error state before ending the budget", async (t) => {
  const s = await resultStream(t);
  await s.send("held");
  s.result({ ...cappedResult, total_cost_usd: 2 });
  await Promise.resolve();
  assert.deepEqual(s.calls, [
    ["cost", 2, undefined],
    ["state", "api_error", false],
    ["budget"],
  ]);
});

void test("a spend cap without cost ends the budget before the state write", async (t) => {
  const s = await resultStream(t);
  s.result(cappedResult);
  assert.deepEqual(s.calls, [["budget"], ["state", "api_error", false]]);
});

void test("the result keeps the spend cap reason for a message arriving during cancellation", async (t) => {
  const s = await resultStream(t);
  assert.equal(await s.cancel(stream.CAP_REASON), true);
  assert.equal(await s.send("after cap"), "queued");
  s.result();
  assert.match(s.status().notice ?? "", /the spend cap was reached/);
  assert.equal(s.status().queued, 0);
});

void test("a cancelled spend cap still ends the budget and drops messages queued after cancel", async (t) => {
  const s = await resultStream(t);
  assert.equal(await s.cancel(), true);
  assert.equal(await s.send("after cancel"), "queued");
  s.result({ ...cappedResult, total_cost_usd: 1 });
  await Promise.resolve();
  assert.deepEqual(s.calls.splice(0), [
    ["cost", 1, undefined],
    ["state", "idle", true],
    ["budget"],
  ]);
  assert.equal(
    s.status().notice,
    "1 queued message was not sent: the turn was stopped.",
  );
  assert.equal(s.status().unsent, "after cancel");
  assert.equal(s.status().queued, 0);
  await s.send("again");
  await s.send("held");
  s.result({ subtype: "error_during_execution", is_error: true });
  assert.deepEqual(s.calls.at(-1), ["state", "api_error", false]);
  assert.equal(
    s.status().notice,
    "Claude could not answer: error_during_execution. 1 queued message was not sent: the turn failed.",
  );
  assert.equal(s.status().unsent, "held");
  assert.equal(s.status().queued, 0);
});

void test("a limited result drops the queue without an API notice and clears the limit", async (t) => {
  const s = await resultStream(t);
  await s.send("held");
  s.line({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });
  s.result({ is_error: true, result: "limit" });
  assert.deepEqual(s.calls, [
    ["state", "usage_limit_wait", false],
    ["state", "usage_limit_wait", false],
  ]);
  assert.equal(s.status().queued, 0);
  assert.equal(s.status().unsent, "held");
  assert.equal(
    s.status().notice,
    "1 queued message was not sent: the turn failed.",
  );
  await s.send("again");
  s.result({ is_error: true, result: "another error" });
  assert.deepEqual(s.calls.at(-1), ["state", "api_error", false]);
  assert.equal(s.status().notice, "Claude could not answer: another error.");
});

void test("a result clears unanswered requests and the permission wait", async (t) => {
  const s = await resultStream(t);
  s.line(approvalRequest("open").frame);
  assert.deepEqual(
    s.status().requests.map((r) => r.id),
    ["open"],
  );
  assert.deepEqual(s.waits, ["Bash"]);
  s.result();
  assert.deepEqual(s.status().requests, []);
  assert.deepEqual(s.waits, ["Bash", null]);
  assert.deepEqual(s.calls.at(-1), ["state", "idle", false]);
});

for (const end of ["exit", "close"]) {
  void test(`a child ${end} during a turn adds no result writes`, async (t) => {
    const s = await resultStream(t);
    assert.equal(await s.send("held"), "queued");
    if (end === "exit") await s.crash();
    else await stream.stopStream(s.key);
    s.result({
      ...cappedResult,
      total_cost_usd: 1,
      modelUsage: { x: { contextWindow: 200000 } },
    });
    await Promise.resolve();
    assert.equal(s.status().alive, false);
    assert.deepEqual(
      s.calls,
      end === "exit"
        ? [
            ["exit", true],
            ["state", "idle", false],
          ]
        : [],
    );
    assert.equal(s.status().unsent, "held");
  });
}

void test("an unmatched result writes cost once with the saved window and leaves no unanswered message", async (t) => {
  const s = await resultStream(t);
  s.result({ modelUsage: { x: { contextWindow: 200000 } } });
  assert.deepEqual(s.calls.splice(0), [
    ["context", 200000],
    ["state", "idle", false],
  ]);
  assert.equal(s.status().turn, "idle");
  s.result({ total_cost_usd: 2 });
  assert.deepEqual(s.calls, [
    ["cost", 2, 200000],
    ["state", "idle", false],
  ]);
  await s.crash();
  assert.match(s.status().notice ?? "", /code 3/);
  assert.doesNotMatch(s.status().notice ?? "", /got no answer/);
});

for (const when of ["before", "after"]) {
  void test(`late usage for the same message ${when} /effort leaves the next turn usable`, async (t) => {
    const s = await resultStream(t);
    const start = (id: string) =>
      s.line({
        type: "stream_event",
        parent_tool_use_id: null,
        event: {
          type: "message_start",
          message: { id, usage: { input_tokens: 1 } },
        },
      });
    start("original");
    s.result();
    assert.equal(s.status().turn, "idle");
    if (when === "before") start("original");
    await s.choose({ effort: "high" });
    assert.deepEqual(s.calls.at(-1), ["send", "/effort high", null]);
    if (when === "after") start("original");
    s.result();
    assert.equal(s.status().turn, "idle", "effort result");
    assert.equal(stream.streamModelState(s.key)?.effort, "high");
    assert.equal(await s.send("next"), "sent");
    assert.deepEqual(s.calls.at(-1), ["send", "next", "high"]);
    start("next");
    assert.equal(s.status().turn, "running");
    s.result();
    assert.equal(s.status().turn, "idle", "next result");
  });
}

for (const outcome of ["success", "error"]) {
  void test(`an automatic ${outcome} while /effort waits settles the held message before the effort result`, async (t) => {
    const choice: { effort: "low" | "high" } = { effort: "high" };
    const s = await resultStream(t, (text) => {
      if (text === "/effort high") choice.effort = "low";
    });
    s.result();
    await s.choose(choice);
    assert.equal(await s.send("held"), "queued");
    assert.deepEqual(s.calls.splice(0), [
      ["state", "idle", false],
      ["state", "working", false],
      ["send", "/effort high", null],
    ]);
    s.line({
      type: "stream_event",
      parent_tool_use_id: null,
      event: { type: "message_start", message: { id: "automatic" } },
    });
    const failed = outcome === "error";
    s.result({
      subtype: outcome,
      is_error: failed,
      result: "automatic failure",
      total_cost_usd: 1,
      modelUsage: { main: { contextWindow: 200000 } },
    });
    assert.deepEqual(s.calls.splice(0), [
      ["cost", 1, 200000],
      ["state", failed ? "api_error" : "working", false],
      ...(failed ? [] : [["send", "held", "low"]]),
    ]);
    assert.equal(s.status().turn, failed ? "idle" : "running");
    assert.equal(s.status().queued, 0);
    assert.equal(s.status().unsent, failed ? "held" : null);
    assert.equal(
      s.status().notice,
      failed
        ? "Claude could not answer: automatic failure. 1 queued message was not sent: the turn failed."
        : null,
    );
    assert.equal(stream.streamModelState(s.key)?.effort, "low");
    s.result({ total_cost_usd: 3 });
    assert.deepEqual(s.calls, [
      ["cost", 2, 200000],
      ["state", "idle", false],
    ]);
    assert.equal(s.status().turn, "idle");
    assert.equal(stream.streamModelState(s.key)?.effort, "high");
    assert.equal(s.persistedEffort(), "low");
  });
}

void test("a held message result cannot confirm a later effort choice", async (t) => {
  const choice: { effort: "low" | "high" } = { effort: "low" };
  const s = await resultStream(t, (text) => {
    if (text === "/effort low") choice.effort = "high";
  });
  s.result();
  await s.choose({ effort: "high" });
  await s.send("held");
  s.line({
    type: "stream_event",
    parent_tool_use_id: null,
    event: { type: "message_start", message: { id: "automatic" } },
  });
  s.result();
  s.result();
  await s.choose(choice);
  assert.equal(stream.streamModelState(s.key)?.effort, "high");
  s.result();
  assert.equal(stream.streamModelState(s.key)?.effort, "high");
  s.result();
  assert.equal(stream.streamModelState(s.key)?.effort, "low");
  assert.equal(s.persistedEffort(), "high");
});

void test("chat stop blocks issuance and revokes before a pending open settles", async (t) => {
  const { startToolServer } =
    await import("../../modules/tool-server/index.js");
  const { lookupProvider } = await import("../../modules/providers/index.js");
  const previous = process.env;
  process.env = { ...previous };
  t.after(() => {
    process.env = previous;
  });
  t.mock.method(Server.prototype, "listen", function (this: Server) {
    queueMicrotask(() => this.emit("listening"));
    return this;
  });
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  t.after(await startToolServer(true, () => Promise.resolve("")));
  const launch = { argv: ["fake"], env: {}, cwd: env.root };
  const done = () => Promise.resolve();
  stream.setStreamOwner("chat", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => Promise.resolve(launch),
    setState: done,
    addCost: done,
    setContextMax: done,
    setModelChoice: done,
  });
  const key = "chat:a";
  const start = () => stream.startStream("a", key, launch, "go");
  let opened = () => {};
  const opening = new Promise<void>((resolve) => {
    opened = resolve;
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const provider = lookupProvider("claude");
  const calls: string[][] = [];
  const open: typeof provider.open = async (input) => {
    calls.push([...(input.claude?.argv ?? [])]);
    if (calls.length === 1) throw new Error("stopped");
    opened();
    await gate;
    throw new Error("open failed");
  };
  t.mock.method(provider, "open", open);
  const queued = start();
  await Promise.all([
    assert.rejects(queued, /stopped/),
    stream.stopStream(key),
  ]);
  assert.deepEqual(calls, [["fake"]]);
  const launching = start();
  await opening;
  const folder = path.join(env.dispatchDir, "mcp-tools");
  assert.equal(fs.readdirSync(folder).length, 1);
  const stopping = stream.stopStream(key);
  const stopped: string[] = [];
  t.mock.method(
    lookupProvider("codex"),
    "stop",
    (id: string) => {
      stopped.push(id);
      return Promise.resolve();
    },
    {},
  );
  const again = stream.stopStream(key, "spend cap", "codex");
  assert.deepEqual(fs.readdirSync(folder), []);
  release();
  await Promise.all([
    assert.rejects(launching, /open failed/),
    stopping,
    again,
  ]);
  assert.deepEqual(stopped, [key]);
  assert.deepEqual(fs.readdirSync(folder), []);
});
