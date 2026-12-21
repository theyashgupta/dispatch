import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { WARMING_ROW } from "../../test-support/fake-tmux.js";
import { writeFakeClaudeTui } from "../../test-support/fake-claude-tui.js";
import { holdTestQuestion } from "../../test-support/held-question.js";
import type { SendReason } from "./supervisor-send.js";
import type {
  Card,
  OrchestrationEvent,
  Session,
} from "../../../shared/types.js";

const env = isolateEnv();
const { run } = await import("../../shared/exec/index.js");
const { capturePane, TMUX_SERVER_ARGS } =
  await import("../../shared/tmux/index.js");
const { resolveBinaryPath } = await import("../../shared/binary/index.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const { sendConfirmed, sendLine } = await import("./supervisor-send.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

const events: Omit<OrchestrationEvent, "id">[] = [];
setBoardRepository(
  fakeBoardRepository({
    getCard: () => undefined,
    appendOrchestrationEvent: (e) => {
      events.push(e);
      return { ...e, id: events.length };
    },
  }),
);

after(async () => {
  await run("tmux", [...TMUX_SERVER_ARGS, "kill-server"]).catch(
    () => undefined,
  );
  env.cleanup();
});

const FAST = { readyMs: 2_000, settleMs: 300, confirmMs: 1_500, pollMs: 100 };

interface Pane {
  card: Card;
  session: Session;
  transcript: string;
  keyLog: string;
  root: string;
}

function readJsonl(file: string): Record<string, unknown>[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const userTexts = (pane: Pane) =>
  readJsonl(pane.transcript)
    .filter((e) => e.type === "user")
    .map((e) => (e.message as { content: string }).content);

async function startPane(
  name: string,
  scenario: Record<string, unknown>,
  writes = true,
): Promise<Pane> {
  const root = fs.mkdtempSync(path.join(env.root, `${name}-`));
  const transcript = path.join(root, "transcript.jsonl");
  fs.writeFileSync(transcript, "");
  const keyLog = path.join(root, "keys.jsonl");
  const scenarioFile = path.join(root, "scenario.json");
  fs.writeFileSync(
    scenarioFile,
    JSON.stringify({
      ...(writes ? { transcriptPath: transcript } : {}),
      keyLogPath: keyLog,
      logAllKeys: true,
      statusRows: ["  ⏵⏵ accept edits on"],
      ...scenario,
    }),
  );
  const bin = writeFakeClaudeTui(root);
  await run("tmux", [
    ...TMUX_SERVER_ARGS,
    "new-session",
    "-d",
    "-s",
    name,
    "-x",
    "120",
    "-y",
    "60",
    `FAKE_CLAUDE_SCENARIO='${scenarioFile}' '${bin}'`,
  ]);
  const session = {
    id: `${name}-session`,
    createdAt: "",
    updatedAt: "",
    tmuxSession: name,
    transcriptPath: transcript,
    workspace: { folder: root, repos: [] },
  } as Session;
  const card = {
    id: `${name}-card`,
    workspacePath: root,
    sessions: [session],
  } as unknown as Card;
  await waitFor(
    async () =>
      /accept edits on|warming up/.test(await capturePane(`=${name}:`)),
    5_000,
    "the fake CLI draws its status row",
  );
  return { card, session, transcript, keyLog, root };
}

const enters = (pane: Pane) =>
  readJsonl(pane.keyLog).filter((k) => k.key === "enter").length;

void test(
  "a short line is confirmed and appears once in the transcript",
  { skip: !hasTmux },
  async () => {
    const pane = await startPane("send-short", {});
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "run the next phase",
      "continue",
      FAST,
    );
    assert.equal(result, "confirmed");
    assert.deepEqual(userTexts(pane), ["run the next phase"]);
    assert.equal(enters(pane), 1);
  },
);

void test(
  "a dropped first Enter is confirmed after the one retry Enter",
  { skip: !hasTmux },
  async () => {
    const pane = await startPane("send-drop", { dropEnters: 1 });
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "resume the loop",
      "continue",
      FAST,
    );
    assert.equal(result, "confirmed");
    assert.deepEqual(userTexts(pane), ["resume the loop"]);
    assert.equal(enters(pane), 2);
  },
);

void test(
  "a send the transcript never shows is retried once and reported as one event",
  { skip: !hasTmux },
  async () => {
    const before = events.length;
    const pane = await startPane("send-lost", {}, false);
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "are you there",
      "continue",
      FAST,
    );
    assert.equal(result, "unconfirmed");
    assert.equal(enters(pane), 2);
    const added = events.slice(before);
    assert.equal(added.length, 1);
    assert.equal(added[0].kind, "supervisor_action");
    assert.equal(added[0].data.result, "unconfirmed");
    assert.equal(added[0].sessionId, pane.session.id);
  },
);

async function frozenPane(name: string): Promise<Pane> {
  const freezeFile = path.join(env.root, `${name}.freeze`);
  fs.writeFileSync(freezeFile, "");
  return startPane(name, { freezeFile });
}

void test(
  "a line held in the prompt box is unconfirmed",
  { skip: !hasTmux },
  async () => {
    const before = events.length;
    const pane = await frozenPane("send-held");
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "run the next phase",
      "continue",
      FAST,
    );
    assert.equal(result, "unconfirmed");
    assert.equal(events.length, before + 1);
    assert.equal(events.at(-1)?.data.reason, "held in prompt box");
    assert.deepEqual(userTexts(pane), []);
  },
);

void test(
  "a line in the transcript but still in the box is unconfirmed",
  { skip: !hasTmux },
  async () => {
    const before = events.length;
    const pane = await frozenPane("send-held-seen");
    const text = "run the next phase";
    setTimeout(
      () =>
        fs.appendFileSync(
          pane.transcript,
          `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`,
        ),
      FAST.settleMs + 100,
    );
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      text,
      "continue",
      FAST,
    );
    assert.equal(result, "unconfirmed");
    assert.equal(userTexts(pane).length, 1);
    assert.equal(events.length, before + 1);
    assert.equal(events.at(-1)?.data.reason, "held in prompt box");
  },
);

async function assertNoBuffers() {
  const { stdout } = await run("tmux", [...TMUX_SERVER_ARGS, "list-buffers"]);
  assert.equal(stdout.trim(), "");
}

for (const [name, text, expected] of [
  ["500", "a".repeat(498) + "\tb", "a".repeat(498) + " b"],
  ["501", "a".repeat(499) + "\tb"],
  ["600", "a".repeat(600)],
  ["5000", "0123456789".repeat(500)],
  ["lines", "first\n\nsecond\nthird"],
  ["tree", "tree\n├── src │ a\n───\n─── end"],
  ["slash", "/example\nnext"],
  ["quotes", "'\" `echo hello` $(date) $HOME\nend"],
  ["escape", "one\r\n\u001b[201~two\rthree", "one\n[201~two\nthree"],
  ["marker", "[Pasted text #1 +12 lines]"],
]) {
  void test(
    `user input reaches the transcript once for ${name}`,
    { skip: !hasTmux },
    async () => {
      const pane = await startPane("send-" + name, {});
      const result = await sendLine(
        pane.card,
        pane.session,
        text,
        "user_input",
        FAST,
      );
      assert.deepEqual(result, { result: "confirmed" });
      assert.equal(
        fs.existsSync(path.join(pane.root, ".dispatch-input")),
        false,
      );
      assert.deepEqual(userTexts(pane), [expected ?? text]);
      assert.equal(enters(pane), 1);
      await assertNoBuffers();
    },
  );
}

void test(
  "a matching prefix in a new transcript cannot confirm a paste",
  { skip: !hasTmux },
  async () => {
    const pane = await startPane("send-prefix-match", {});
    const other = path.join(pane.root, "other.jsonl");
    const prefix = "a".repeat(600);
    fs.writeFileSync(
      other,
      JSON.stringify({ type: "user", message: { content: prefix + "wrong" } }) +
        "\n",
    );
    let reads = 0;
    const result = await sendLine(
      pane.card,
      pane.session,
      prefix + "right",
      "resume",
      { ...FAST, confirmMs: 300 },
      () => Promise.resolve(reads++ === 0 ? pane.transcript : other),
    );
    assert.equal(result.reason, "not in transcript");
    assert.equal(enters(pane), 2);
    assert.deepEqual(userTexts(pane), [prefix + "right"]);
    await assertNoBuffers();
  },
);

void test(
  "control characters in the text become single spaces and one Enter is sent",
  { skip: !hasTmux },
  async () => {
    const pane = await startPane("send-control", {});
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "go\t\u001bon",
      "continue",
      FAST,
    );
    assert.equal(result, "confirmed");
    assert.deepEqual(userTexts(pane), ["go on"]);
    assert.doesNotMatch(userTexts(pane)[0], /\p{Cc}/u);
    assert.equal(enters(pane), 1);
  },
);

void test(
  "no key is sent while a usage limit menu is open",
  { skip: !hasTmux },
  async () => {
    const before = events.length;
    const pane = await startPane("send-dialog", {
      prompt: "",
      transcript: ["❯ /rate-limit-options"],
      dialog: {
        title: "What do you want to do?",
        rows: [
          "1. Stop and wait for limit to reset",
          "2. Wait here, then continue automatically at 8:30am",
          "3. Switch to usage credits",
        ],
        cursor: 0,
      },
    });
    const result = await sendConfirmed(
      pane.card,
      pane.session,
      "hello",
      "continue",
      FAST,
    );
    assert.equal(result, "unconfirmed");
    assert.deepEqual(readJsonl(pane.keyLog), []);
    assert.deepEqual(userTexts(pane), []);
    assert.equal(events.length, before + 1);
    assert.equal(events.at(-1)?.data.reason, "not ready");
  },
);

void test(
  "a text that starts with a hyphen or ends with a semicolon is typed exactly as written",
  { skip: !hasTmux },
  async () => {
    const texts = ["- pick the second option", "-1", "hello;", "a\\;", ";"];
    for (const [i, text] of texts.entries()) {
      const pane = await startPane(`send-literal-${i}`, {});
      const result = await sendConfirmed(
        pane.card,
        pane.session,
        text,
        "continue",
        FAST,
      );
      assert.equal(result, "confirmed", text);
      assert.deepEqual(userTexts(pane), [text]);
      assert.equal(enters(pane), 1, text);
    }
  },
);

void test(
  "a text ending in two semicolons is typed exactly as written",
  { skip: !hasTmux },
  async () => {
    const texts = ["run a;;", ";;", "a;\\;;"];
    for (const [i, text] of texts.entries()) {
      const pane = await startPane(`send-double-semicolon-${i}`, {});
      const result = await sendConfirmed(
        pane.card,
        pane.session,
        text,
        "continue",
        FAST,
      );
      assert.equal(result, "confirmed", text);
      assert.deepEqual(userTexts(pane), [text]);
      assert.equal(enters(pane), 1, text);
    }
  },
);

function ownPane(pane: Pane): void {
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => ({ ...pane.card, activeSessionId: pane.session.id }),
      appendOrchestrationEvent: (e) => {
        events.push(e);
        return { ...e, id: events.length };
      },
    }),
  );
}

const permissionDialog = {
  title: "Do you want to proceed?",
  rows: ["1. Yes", "2. No"],
  cursor: 0,
};

async function assertPasteRefused(
  pane: Pane,
  text: string,
  reason: SendReason,
  session = pane.session,
  kind = "user_input",
) {
  const result = await sendLine(pane.card, session, text, kind, FAST);
  assert.deepEqual(result, { result: "unconfirmed", reason });
  assert.deepEqual(readJsonl(pane.keyLog), []);
  assert.deepEqual(userTexts(pane), []);
  await assertNoBuffers();
}

for (const [size, text] of [
  ["600-character", "a".repeat(600)],
  ["multiline", "first\nsecond"],
]) {
  for (const [name, scenario, reason] of [
    ["draft", { prompt: "❯ unfinished" }, "draft"],
    [
      "permission",
      { prompt: "", dialog: permissionDialog },
      "permission dialog",
    ],
  ] as const) {
    void test(
      `a ${size} paste sends no keys for ${reason}`,
      { skip: !hasTmux },
      async () => {
        const pane = await startPane(`send-${name}-${size}`, scenario);
        await assertPasteRefused(pane, text, reason);
      },
    );
  }

  void test(
    `a queued startup prompt blocks a ${size} paste`,
    { skip: !hasTmux },
    async () => {
      const before = events.length;
      const pane = await startPane(`send-warm-${size}`, {
        prompt: "❯ queued",
        statusRows: [WARMING_ROW],
      });
      await assertPasteRefused(
        pane,
        text,
        "not ready",
        pane.session,
        "continue",
      );
      assert.equal(events.length, before + 1);
      assert.equal(events.at(-1)?.data.reason, "not ready");
    },
  );

  void test(
    `a ${size} paste never reaches a session whose name extends the target`,
    { skip: !hasTmux },
    async () => {
      const name = `send-${size}-pre`;
      const longer = await startPane(name + "fix", {});
      const missing = {
        ...longer.session,
        id: name + "-session",
        tmuxSession: name,
      };
      await assertPasteRefused(longer, text, "no tmux session", missing);
      assert.equal(events.at(-1)?.data.reason, "no tmux session");
    },
  );

  void test(
    `a held question blocks a ${size} paste on a ready pane`,
    { skip: !hasTmux },
    async (t) => {
      const pane = await startPane(`send-question-${size}`, {});
      ownPane(pane);
      const held = await holdTestQuestion(t, pane.card.id, pane.session.id);
      await assertPasteRefused(pane, text, "question open");
      await held.end();
    },
  );

  void test(
    `a waiting terminal move blocks a stale session's ${size} paste`,
    { skip: !hasTmux },
    async () => {
      const pane = await startPane(`send-move-${size}`, {});
      ownPane(pane);
      const stale = { ...pane.session };
      pane.session.terminalMove = { accountId: "other", phase: "waiting" };
      await assertPasteRefused(pane, text, "dialog opened", stale);
    },
  );

  void test(
    `a permission dialog after a ${size} paste blocks Enter`,
    { skip: !hasTmux },
    async () => {
      const pane = await startPane(`send-late-${size}`, {});
      ownPane(pane);
      const sending = sendLine(pane.card, pane.session, text, "user_input", {
        ...FAST,
        settleMs: 1_500,
      });
      const capture = () => capturePane(`=${pane.session.tmuxSession}:`);
      await waitFor(
        async () =>
          (await capture())
            .replace(/\s/g, "")
            .includes(text.replace(/\s/g, "")),
        5_000,
        "the full paste reaches the prompt",
      );
      const file = path.join(pane.root, "scenario.json");
      const scenario = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
        string,
        unknown
      >;
      fs.writeFileSync(
        file,
        JSON.stringify({
          ...scenario,
          menuBelowBox: true,
          dialog: permissionDialog,
        }),
      );
      assert.deepEqual(await sending, {
        result: "unconfirmed",
        reason: "dialog opened",
      });
      assert.ok((await capture()).includes(permissionDialog.title));
      assert.equal(enters(pane), 0);
      assert.deepEqual(userTexts(pane), []);
      await assertNoBuffers();
    },
  );
}

void test(
  "a question held after the line was typed gets no Enter",
  { skip: !hasTmux },
  async (t) => {
    const pane = await startPane("send-question-late", {});
    ownPane(pane);
    const sending = sendLine(
      pane.card,
      pane.session,
      "run the next phase",
      "continue",
      { ...FAST, settleMs: 1_500 },
    );
    await waitFor(
      async () =>
        (await capturePane(`=${pane.session.tmuxSession}:`)).includes(
          "run the next phase",
        ),
      5_000,
      "the line is typed",
    );
    const held = await holdTestQuestion(t, pane.card.id, pane.session.id);
    assert.equal((await sending).reason, "dialog opened");
    assert.equal(enters(pane), 0);
    await held.end();
  },
);

for (const scenario of ["late", "unrelated", "missing", "unknown"]) {
  void test(
    `/clear confirmation when the transcript is ${scenario}`,
    { skip: !hasTmux },
    async () => {
      const pane = await startPane(`send-reset-${scenario}`, {}, false);
      const file = scenario === "unknown" ? null : pane.transcript;
      let reads = 0;
      const transcriptOf = () => {
        if (++reads === 2 && scenario !== "missing") {
          const id = scenario === "unrelated" ? "other" : "transcript";
          const link = {
            type: "derived-from",
            v: 1,
            sessionId: "next",
            sessions: [{ type: "claude_code_session", id, via: "clear" }],
          };
          const command = {
            type: "user",
            message: {
              role: "user",
              content: "<command-name>/clear</command-name>",
            },
          };
          fs.writeFileSync(
            path.join(pane.root, "next.jsonl"),
            `${JSON.stringify(link)}\n${JSON.stringify(command)}\n`,
          );
        }
        return Promise.resolve(file);
      };
      const timing = { ...FAST, confirmMs: 300 };
      const outcome = await sendLine(
        pane.card,
        pane.session,
        "/clear",
        "chat",
        timing,
        transcriptOf,
      );
      if (scenario === "late") {
        assert.deepEqual(outcome, { result: "confirmed" });
        assert.equal(enters(pane), 1);
      } else {
        assert.deepEqual(outcome, {
          result: "unconfirmed",
          reason: "not in transcript",
        });
        assert.equal(enters(pane), 2);
        assert.ok(reads <= 1 + 2 * (1 + timing.confirmMs / timing.pollMs));
      }
    },
  );
}

async function draftPane(t: TestContext, id: string) {
  const { installFakeTmux } = await import("../../test-support/fake-tmux.js");
  const isolated = isolateEnv();
  t.after(() => isolated.cleanup());
  const fake = installFakeTmux(isolated);
  const session = {
    id,
    tmuxSession: "term",
    state: "idle",
    hookRoutedAt: new Date().toISOString(),
  } as Session;
  const card = { id: "card", sessions: [session] } as Card;
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => card,
      setTurnEnded: () => Promise.resolve(),
      setSessionStateIfSession: () => Promise.resolve(true),
      appendOrchestrationEvent: (event) => ({ ...event, id: 1 }),
    }),
  );
  const pane = "❯ draft\n──────\n  ⏵⏵ bypass permissions on";
  const send = (kind: string) =>
    sendLine(
      card,
      session,
      "yes",
      kind,
      { readyMs: 0, settleMs: 0, confirmMs: 0, pollMs: 1 },
      () => Promise.resolve(null),
    );
  const keys = () =>
    fs
      .readFileSync(path.join(fake.state, "calls.log"), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("send-keys"))
      .map((line) => line.split("\t").at(-1));

  return { card, session, fake, pane, send, keys };
}

void test("a user send preserves a draft typed after /clear", async (t) => {
  const { applyHookEvent } = await import("./hook-events.js");
  const { card, session, fake, pane, send, keys } = await draftPane(
    t,
    "cleared",
  );
  await applyHookEvent(card.id, session.id, {
    hook_event_name: "SessionStart",
    source: "clear",
  });
  fake.reset({ pane });
  assert.equal((await send("user_input")).reason, "draft");
  assert.deepEqual(keys(), []);
});

void test("only a user send can clear an unchanged draft after Stop", async (t) => {
  const { recordTurnStopped, turnStopped } = await import("./session-turn.js");
  const { card, session, fake, pane, send, keys } = await draftPane(
    t,
    "stopped",
  );
  fake.reset({ pane });
  assert.equal((await send("user_input")).reason, "draft");
  await recordTurnStopped(card.id, session.id);
  assert.equal((await send("continue")).reason, "not ready");
  assert.deepEqual(keys(), []);
  for (const blocked of [
    pane + " · esc to interrupt",
    "  ❯ /clear      Start a new session",
    pane + "\n  ❯ 1. Yes\n  2. No\n  Esc to cancel",
  ]) {
    fake.reset({ pane: blocked });
    assert.equal((await send("user_input")).reason, "not ready");
    assert.deepEqual(keys(), []);
  }
  fake.reset({ pane, "after.term": "❯ another draft" });
  assert.equal((await send("user_input")).reason, "draft");
  assert.deepEqual(keys(), []);
  assert.equal(turnStopped(card.id, session.id), true);
  fake.reset({ pane, "next.term.1": "❯ another draft" });
  assert.equal((await send("user_input")).reason, "draft");
  assert.deepEqual(keys(), ["C-u"]);
  assert.equal(turnStopped(card.id, session.id), false);
});

void test("send confirmation follows new user entries beyond the transcript tail", async (t) => {
  const { installFakeTmux } = await import("../../test-support/fake-tmux.js");
  const isolated = isolateEnv();
  t.after(() => isolated.cleanup());
  const fake = installFakeTmux(isolated);
  const session = { id: "send", tmuxSession: "term" } as Session;
  const card = { id: "card", sessions: [session] } as Card;
  const file = path.join(isolated.root, "before.jsonl");
  const next = path.join(isolated.root, "after.jsonl");
  const text = "check the tests";
  const user =
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "text", text }] },
    }) + "\n";
  const blob =
    JSON.stringify({ type: "api-request-blob", data: "x".repeat(110 * 1024) }) +
    "\n";
  const send = async (append: string, current = file) => {
    fake.reset({ pane: '❯ Try "refactor <filepath>"\n──────\n' + WARMING_ROW });
    fs.writeFileSync(file, blob + user);
    let reads = 0;
    return sendLine(
      card,
      session,
      text,
      "user_input",
      { readyMs: 0, settleMs: 0, confirmMs: 0, pollMs: 1 },
      () => {
        if (++reads === 1) return Promise.resolve(file);
        if (reads === 2) fs.appendFileSync(current, append);
        return Promise.resolve(current);
      },
    );
  };
  assert.deepEqual(await send(""), {
    result: "unconfirmed",
    reason: "not in transcript",
  });
  assert.deepEqual(await send(user, next), { result: "confirmed" });
  assert.deepEqual(await send(blob + user + blob.repeat(5)), {
    result: "confirmed",
  });
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.equal(log.match(/Enter$/gm)?.length, 1);
});

for (const held of [true, false]) {
  void test(
    held
      ? "a marker in the box prevents confirmation after both Enters"
      : "a paste confirms when Enter clears its marker",
    async (t) => {
      const { card, session, fake, keys } = await draftPane(t, "marker");
      const file = path.join(fake.state, "chat.jsonl");
      const text = "first\nsecond";
      const ready = "❯ \n──────\n  ⏵⏵ bypass permissions on";
      const marker = ready.replace("❯ ", "❯ [Pasted text #1 +1 line]");
      fake.reset({
        pane: ready,
        "polling.term": "",
        "poll.term.0": ready,
        "poll.term.1": ready,
        "poll.term.2": marker,
        ...(!held && { "poll.term.3": ready }),
      });
      fs.writeFileSync(file, "");
      let reads = 0;
      const outcome = await sendLine(
        card,
        session,
        text,
        "user_input",
        { readyMs: 0, settleMs: 0, confirmMs: 0, pollMs: 1 },
        () => {
          if (++reads === 2)
            fs.appendFileSync(
              file,
              JSON.stringify({ type: "user", message: { content: text } }) +
                "\n",
            );
          return Promise.resolve(file);
        },
      );
      if (held) {
        assert.deepEqual(outcome, {
          result: "unconfirmed",
          reason: "held in prompt box",
        });
        assert.deepEqual(keys(), ["C-u", "Enter", "Enter"]);
      } else {
        assert.deepEqual(outcome, { result: "confirmed" });
        assert.deepEqual(keys(), ["C-u", "Enter"]);
      }
      const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
      assert.match(log, /^paste-buffer\t.*\t-p\t-d$/m);
      const temp = /^load-buffer\t-b\t[^\t]+\t(.+)$/m.exec(log)?.[1];
      assert.ok(temp);
      assert.equal(fs.existsSync(temp), false);
    },
  );
}
