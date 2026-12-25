import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProviderSession } from "../../modules/providers/index.js";
import type { Card, Session } from "../../../shared/types.js";
import { TERMINAL_ONLY_REASON } from "../../../shared/chat-commands.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";

const env = isolateEnv();
after(() => env.cleanup());
const fake = installFakeTmux(env);
const { setBoardRepository } = await import("../../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
let readCard: () => Card | undefined = () => undefined;
const repository = fakeBoardRepository({
  appendOrchestrationEvent: (e) => ({ ...e, id: 1 }),
  getCard: () => readCard(),
});
setBoardRepository(repository);
const { getProvider, lookupProvider } =
  await import("../../modules/providers/index.js");
const {
  cardCommands,
  checkedInput,
  lastChatSend,
  sessionTools,
  streamSendInput,
  userSendInput,
  withCardBusy,
} = await import("./session-input.js");
const realSend = sessionTools.send;
const fakeHome = env.home;
fs.mkdirSync(path.join(fakeHome, ".claude/commands"), { recursive: true });
fs.writeFileSync(
  path.join(fakeHome, ".claude/commands/pr.md"),
  "---\ndescription: Open a pull request\n---\n",
);

const sends: string[] = [];
let hold: Promise<void> = Promise.resolve();
sessionTools.send = async (_card, _session, text, kind) => {
  await hold;
  sends.push(`${kind}:${text}`);
  return "confirmed";
};

const streamSends: string[] = [];
let streamAnswer: "sent" | "queued" = "sent";
let openRequests = 0;
let streamContent: unknown = null;
sessionTools.sendStream = (_cardId, sessionId, text) => {
  streamContent = text;
  streamSends.push(
    `${sessionId}:${typeof text === "string" ? text : "blocks"}`,
  );
  return Promise.resolve(streamAnswer);
};
sessionTools.streamStatus = () =>
  ({
    requests: Array.from({ length: openRequests }, () => ({})),
  }) as unknown as ReturnType<typeof sessionTools.streamStatus>;

function cardWith(session: Partial<Session> | null, extra: Partial<Card> = {}) {
  return {
    id: `C-${Math.random()}`,
    activeSessionId: "s1",
    sessions:
      session === null ? [] : [{ id: "s1", tmuxSession: "dsp-C", ...session }],
    ...extra,
  } as unknown as Card;
}

async function refusedWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (err: { code?: string }) => err.code === code);
}

void test("a reply reaches the live session as user input", async () => {
  sends.length = 0;
  assert.equal(await userSendInput(cardWith({}), "go on"), "confirmed");
  assert.deepEqual(sends, ["user_input:go on"]);
});

void test("a reply is refused without a live session, in a keyless state or on a paused card", async () => {
  sends.length = 0;
  await refusedWith(userSendInput(cardWith(null), "x"), "no-live-session");
  await refusedWith(
    userSendInput(cardWith({ state: "permission_prompt" }), "x"),
    "session-state-refused",
  );
  await refusedWith(
    userSendInput(cardWith({}, { paused: {} as Card["paused"] }), "x"),
    "session-state-refused",
  );
  assert.deepEqual(sends, []);
});

void test("a reply that starts with a mode character or is empty is refused", async () => {
  for (const text of ["", "  ", "! rm", "@file", "#note", "&bg"]) {
    await refusedWith(userSendInput(cardWith({}), text), "invalid-text");
  }
});

void test("a second reply on the same card while one runs is session-busy", async () => {
  let release = () => {};
  hold = new Promise((r) => (release = r));
  const card = cardWith({});
  const first = userSendInput(card, "first");
  await refusedWith(userSendInput(card, "second"), "session-busy");
  release();
  assert.equal(await first, "confirmed");
  hold = Promise.resolve();
  assert.equal(await userSendInput(card, "third"), "confirmed");
});

function streamCard(session: Partial<Session> = {}, extra: Partial<Card> = {}) {
  return cardWith(
    { tmuxSession: undefined, runtime: "stream", ...session },
    extra,
  );
}

void test("cardCommands uses the active session folder and runtime", async () => {
  const workspacePath = fs.mkdtempSync(path.join(fakeHome, "project-"));
  const folder = path.join(workspacePath, ".claude/commands");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "local.md"), "Local");

  const stream = await cardCommands(streamCard({ workspacePath }));
  const tmux = await cardCommands(cardWith({ workspacePath }));
  assert.ok(stream.some((c) => c.name === "local"));
  assert.ok(stream.some((c) => c.name === "context"));
  assert.ok(!tmux.some((c) => c.name === "context"));
});

void test("a reply to a stream session is written to the stream: confirmed when sent, queued mid-turn", async () => {
  streamSends.length = 0;
  sends.length = 0;
  streamAnswer = "sent";
  assert.equal(await userSendInput(streamCard(), "go on"), "confirmed");
  streamAnswer = "queued";
  assert.equal(
    await userSendInput(streamCard({ state: "working" }), "and this"),
    "queued",
  );
  streamAnswer = "sent";
  assert.deepEqual(streamSends, ["s1:go on", "s1:and this"]);
  assert.deepEqual(sends, [], "nothing is typed into a pane");
});

void test("a stream reply is refused while paused, lost, open in a terminal or with a request open", async () => {
  streamSends.length = 0;
  await refusedWith(
    userSendInput(streamCard({}, { paused: {} as Card["paused"] }), "x"),
    "session-state-refused",
  );
  await refusedWith(
    userSendInput(streamCard({}, { sessionLost: true }), "x"),
    "no-live-session",
  );
  await refusedWith(
    userSendInput(streamCard({ tmuxSession: "dsp-fork" }), "x"),
    "session-state-refused",
  );
  openRequests = 1;
  try {
    for (const state of ["permission_prompt", "needs_input"] as const) {
      await refusedWith(
        userSendInput(streamCard({ state }), "x"),
        "session-state-refused",
      );
    }
  } finally {
    openRequests = 0;
  }
  await refusedWith(userSendInput(streamCard(), "!ls"), "invalid-text");
  assert.deepEqual(streamSends, []);
});

void test("a stream session at a request state with no open request takes the reply", async () => {
  streamSends.length = 0;
  assert.equal(
    await userSendInput(streamCard({ state: "permission_prompt" }), "x"),
    "confirmed",
  );
  assert.deepEqual(streamSends, ["s1:x"]);
});

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "input-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8, 1),
]);
const PDF = Buffer.from("%PDF-1.7\n");
const b64 = (bytes: Buffer) => bytes.toString("base64");
const uploadsOf = (root: string) => {
  const dir = path.join(root, ".dispatch-uploads");
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((n) => n !== ".gitignore")
    : [];
};

function workspace(name: string): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  return dir;
}

void test("a terminal reply saves every attachment and keeps line breaks before the paths", async () => {
  sends.length = 0;
  const root = workspace("term");
  const card = cardWith({ workspacePath: root });
  const files = [
    { name: "shot.png", data: b64(PNG) },
    { name: "notes.txt", data: b64(Buffer.from("a\nb")) },
  ];
  assert.equal(await userSendInput(card, "", files), "confirmed");
  assert.equal(uploadsOf(root).length, 2);
  const dir = path.join(root, ".dispatch-uploads");
  const line = sends[0]?.replace(/^user_input:/, "") ?? "";
  assert.match(line, /^Attached files: /);
  assert.equal(lastChatSend(card.id)?.line, line);
  assert.ok(!line.includes("\n"));
  for (const name of uploadsOf(root))
    assert.ok(line.includes(path.join(dir, name)));
  sends.length = 0;
  await userSendInput(card, "look\nhere", files.slice(1));
  assert.equal(lastChatSend(card.id)?.text, "look\nhere");
  assert.equal(
    lastChatSend(card.id)?.line,
    sends[0]?.slice("user_input:".length),
  );
  assert.match(sends[0] ?? "", /^user_input:look\nhere Attached files: \//);
});

void test("a stream reply sends images as blocks and names saved PDF and text files", async () => {
  const root = workspace("stream");
  const result = await userSendInput(
    streamCard({ workspacePath: root }),
    "check",
    [
      { name: "a.png", data: b64(PNG) },
      { name: "spec.pdf", data: b64(PDF) },
    ],
  );
  assert.equal(result, "confirmed");
  assert.equal(uploadsOf(root).length, 2);
  const [saved] = uploadsOf(root).filter((name) => name.endsWith(".pdf"));
  assert.match(saved, /^[0-9a-f]{12}-spec\.pdf$/);
  assert.deepEqual(streamContent, [
    {
      type: "text",
      text: `check\n\nAttached files: ${path.join(root, ".dispatch-uploads", saved)}`,
    },
    {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: b64(PNG) },
    },
  ]);
  await userSendInput(streamCard({ workspacePath: root }), "  ", [
    { name: "a.png", data: b64(PNG) },
  ]);
  assert.deepEqual(streamContent, [
    {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: b64(PNG) },
    },
  ]);
});

void test("each attachment rule refuses with invalid-attachment, its rule and the file, before any send or write", async () => {
  sends.length = 0;
  const root = workspace("refused");
  const card = cardWith({ workspacePath: root });
  const big = Buffer.alloc(10 * 1024 * 1024 + 1);
  PNG.copy(big);
  const image = b64(big.subarray(0, -1));
  const cases: [
    { name: string; data: string }[],
    string,
    string | undefined,
  ][] = [
    [
      Array.from({ length: 101 }, () => ({ name: "a.txt", data: "YQ==" })),
      "count",
      undefined,
    ],
    [[{ name: "huge.txt", data: b64(big) }], "size", "huge.txt"],
    [[{ name: "bad.txt", data: "not base64!" }], "encoding", "bad.txt"],
    [
      Array.from({ length: 9 }, () => ({ name: "many", data: image })),
      "total",
      "many",
    ],
    [[{ name: "empty.txt", data: "" }], "type", "empty.txt"],
  ];
  for (const [files, rule, file] of cases) {
    await assert.rejects(
      userSendInput(card, "x", files),
      (err: { code?: string; details?: Record<string, unknown> }) =>
        err.code === "invalid-attachment" &&
        err.details?.rule === rule &&
        err.details.file === file &&
        typeof err.details.reason === "string",
    );
  }
  assert.deepEqual(sends, []);
  assert.deepEqual(uploadsOf(root), []);
});

void test("text rules still hold with attachments, and a state refusal writes no file", async () => {
  const root = workspace("rules");
  const file = [{ name: "a.txt", data: "YQ==" }];
  await refusedWith(
    userSendInput(cardWith({ workspacePath: root }), "!ls", file),
    "invalid-text",
  );
  await refusedWith(userSendInput(cardWith({}), ""), "invalid-text");
  await refusedWith(
    userSendInput(
      cardWith({ workspacePath: root, state: "permission_prompt" }),
      "x",
      file,
    ),
    "session-state-refused",
  );
  assert.deepEqual(uploadsOf(root), []);
  await refusedWith(userSendInput(cardWith({}), "x", file), "uploads-refused");
});

void test("withCardBusy refuses a second step on the same card while one runs", async () => {
  let release = () => {};
  const first = withCardBusy(
    "C-busy",
    () => new Promise<void>((r) => (release = r)),
  );
  await refusedWith(
    withCardBusy("C-busy", () => Promise.resolve()),
    "session-busy",
  );
  release();
  await first;
  assert.equal(await withCardBusy("C-busy", () => Promise.resolve(1)), 1);
});

void test("a listed command is sent as is to a tmux card and a stream card", async () => {
  sends.length = 0;
  streamSends.length = 0;
  streamAnswer = "sent";
  assert.equal(await userSendInput(cardWith({}), "/clear"), "confirmed");
  assert.equal(await userSendInput(cardWith({}), "/pr fix x"), "confirmed");
  assert.equal(await userSendInput(streamCard(), "/clear"), "confirmed");
  assert.equal(await userSendInput(streamCard(), "/pr fix x"), "confirmed");
  assert.deepEqual(sends, ["user_input:/clear", "user_input:/pr fix x"]);
  assert.deepEqual(streamSends, ["s1:/clear", "s1:/pr fix x"]);
});

void test("an unlisted or terminal-only command is refused as command-unsupported", async () => {
  sends.length = 0;
  for (const text of ["/login", "/nosuch"]) {
    for (const card of [cardWith({}), streamCard()]) {
      await assert.rejects(
        userSendInput(card, text),
        (err: {
          status?: number;
          code?: string;
          details?: { reason?: string; message?: string };
        }) =>
          err.status === 400 &&
          err.code === "command-unsupported" &&
          err.details?.reason === TERMINAL_ONLY_REASON &&
          err.details.message === TERMINAL_ONLY_REASON,
      );
    }
  }
  assert.deepEqual(sends, []);
});

void test("a slash inside a text is plain text", async () => {
  sends.length = 0;
  assert.equal(await userSendInput(cardWith({}), "hi /clear"), "confirmed");
  assert.deepEqual(sends, ["user_input:hi /clear"]);
});

void test("a chat or review stream owner resolves a command against its own folder", async () => {
  streamSends.length = 0;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "input-owner-"));
  fs.mkdirSync(path.join(folder, ".claude/commands"), { recursive: true });
  fs.writeFileSync(path.join(folder, ".claude/commands/local.md"), "Local");
  const target = {
    provider: "claude",
    ownerId: "chat-1",
    sessionId: "k1",
    root: folder,
  };
  assert.equal(
    await streamSendInput(target, "/clear", [], () => {}),
    "confirmed",
  );
  assert.equal(
    await streamSendInput(target, "/local", [], () => {}),
    "confirmed",
  );
  await assert.rejects(
    streamSendInput(target, "/login", [], () => {}),
    (err: { code?: string }) => err.code === "command-unsupported",
  );
  await assert.rejects(
    streamSendInput({ ...target, root: fakeHome }, "/local", [], () => {}),
    (err: { code?: string }) => err.code === "command-unsupported",
  );
  assert.deepEqual(streamSends, ["k1:/clear", "k1:/local"]);
});

void test("a client command is refused on the server for a tmux card and a stream card", async () => {
  sends.length = 0;
  streamSends.length = 0;
  for (const text of ["/model opus", "/effort high"]) {
    for (const card of [cardWith({}), streamCard()]) {
      await refusedWith(userSendInput(card, text), "command-unsupported");
    }
  }
  assert.deepEqual([...sends, ...streamSends], []);
});

void test("an overlay command is refused for a tmux card and sent for a stream card", async () => {
  sends.length = 0;
  streamSends.length = 0;
  for (const text of ["/context", "/usage", "/cost"]) {
    await refusedWith(userSendInput(cardWith({}), text), "command-unsupported");
    assert.equal(await userSendInput(streamCard(), text), "confirmed");
  }
  assert.deepEqual(sends, []);
  assert.equal(streamSends.length, 3);
});

void test("a tmux send remembers the transcript boundary before delivery", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "send-"));
  try {
    const transcriptPath = path.join(dir, "turn.jsonl");
    fs.writeFileSync(transcriptPath, "界\n");
    const card = cardWith({ transcriptPath });
    await userSendInput(card, "again");
    assert.equal(lastChatSend(card.id)?.offset, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const permissionReason =
  "Answer the permission question first, in the panel or in the terminal";
const readyPane = "❯ \n? for shortcuts\n";
const dialog = fs.readFileSync(
  new URL(
    "../../test-support/fixtures/panes/permission-d-held.txt",
    import.meta.url,
  ),
  "utf8",
);
void test("a live permission refuses input until only a quote remains above the prompt", async () => {
  const card = cardWith({});
  sends.length = 0;
  fake.reset({ pane: dialog });
  await assert.rejects(userSendInput(card, "yes"), {
    code: "session-state-refused",
    details: {
      reason: permissionReason,
    },
  });
  assert.deepEqual(sends, []);
  fake.reset({ pane: dialog + "\n" + "old line\n".repeat(20) + readyPane });
  assert.equal(await userSendInput(card, "again"), "confirmed");
  assert.deepEqual(sends, ["user_input:again"]);
  fake.reset();
});

void test("a failed pane capture refuses input", async () => {
  fake.reset();
  fs.unlinkSync(path.join(fake.state, "pane"));
  try {
    await refusedWith(
      userSendInput(cardWith({}), "yes"),
      "session-state-refused",
    );
  } finally {
    fake.reset();
  }
});

const fastSend = { readyMs: 1000, settleMs: 0, confirmMs: 0, pollMs: 1 };
const checkpoints = {
  poll: {
    "polling.dsp-C": "",
    "poll.dsp-C.0": dialog,
    "poll.dsp-C.1": readyPane,
  },
  clear: {
    "polling.dsp-C": "",
    "poll.dsp-C.0": readyPane,
    "poll.dsp-C.1": dialog,
  },
  literal: { "next.dsp-C.1": dialog },
};

for (const [stage, changes] of Object.entries(checkpoints)) {
  void test(
    "a permission before " + stage + " refuses the send without typing",
    async (t) => {
      const card = cardWith({});
      fake.reset({ pane: readyPane, ...changes });
      t.mock.method(
        sessionTools,
        "send",
        (c: Card, session: Session, text: string, kind: string) =>
          realSend(c, session, text, kind, fastSend),
      );
      await assert.rejects(userSendInput(card, "yes"), {
        code: "session-state-refused",
        details: { reason: permissionReason },
      });
      const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
      assert.doesNotMatch(log, /send-keys.*(yes|Enter)/);
      assert.equal(log.includes("C-u"), stage === "literal");
      assert.equal(lastChatSend(card.id), undefined);
    },
  );
}

void test("a permission after typing blocks Enter", async (t) => {
  t.after(() => fake.reset());
  const card = cardWith({});
  const { sendLine } = await import("./supervisor-send.js");
  fake.reset({
    pane: readyPane,
    "polling.dsp-C": "",
    "poll.dsp-C.0": readyPane,
    "poll.dsp-C.1": readyPane,
    "poll.dsp-C.2": dialog,
  });
  const outcome = await sendLine(
    card,
    card.sessions![0],
    "yes",
    "user_input",
    { readyMs: 0, settleMs: 0, confirmMs: 0, pollMs: 1 },
    () => Promise.resolve(null),
  );
  assert.equal(outcome.reason, "dialog opened");
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.match(log, /send-keys.*yes/);
  assert.doesNotMatch(log, /send-keys.*Enter/);
});

void test("a send after clear measures the new transcript even if the hook path lags", async () => {
  const transcriptPath = path.join(fakeHome, "old.jsonl");
  const current = path.join(fakeHome, "new.jsonl");
  fs.writeFileSync(transcriptPath, "old conversation\n");
  fs.writeFileSync(current, "new\n");
  const card = cardWith({ transcriptPath, claudeSessionId: "new" });
  await userSendInput(card, "again");
  assert.equal(lastChatSend(card.id)?.path, current);
  assert.equal(lastChatSend(card.id)?.offset, 4);
});

const keyLog = () =>
  fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");

void test("resume waits through a cleared pane for the new prompt", async () => {
  const card = cardWith({});
  const { sendLine } = await import("./supervisor-send.js");
  fake.reset({ pane: "\n".repeat(40), "after.dsp-C": readyPane });
  await sendLine(card, card.sessions![0], "continue", "resume", fastSend, () =>
    Promise.resolve(null),
  );
  assert.match(keyLog(), /send-keys.*continue/);
});

void test("/clear refuses a permission before C-u and types once the dialog closes", async (t) => {
  const card = cardWith({});
  t.mock.method(
    sessionTools,
    "send",
    (c: Card, session: Session, text: string, kind: string) =>
      realSend(c, session, text, kind, fastSend),
  );
  fake.reset({ pane: readyPane, ...checkpoints.clear });
  await assert.rejects(userSendInput(card, "/clear"), {
    code: "session-state-refused",
    details: { reason: permissionReason },
  });
  assert.doesNotMatch(keyLog(), /send-keys/);
  fake.reset({ pane: readyPane });
  await userSendInput(card, "/clear");
  assert.match(keyLog(), /send-keys.*\/clear/);
  assert.match(keyLog(), /send-keys.*Enter/);
});

void test("a session with no card still gets the permission refusal and no key", async () => {
  const card = cardWith({});
  fake.reset({ pane: dialog });
  await assert.rejects(userSendInput(card, "yes"), {
    code: "session-state-refused",
    details: { reason: permissionReason },
  });
  assert.doesNotMatch(keyLog(), /send-keys/);
});

void test("a failed read of the card sends no key", async (t) => {
  t.after(() => {
    readCard = () => undefined;
    fake.reset();
  });
  readCard = () => {
    throw new Error("board unavailable");
  };
  const card = cardWith({});
  const { sendLine } = await import("./supervisor-send.js");
  fake.reset({ pane: readyPane });
  const outcome = await sendLine(
    card,
    card.sessions![0],
    "yes",
    "user_input",
    fastSend,
    () => Promise.resolve(null),
  );
  assert.equal(outcome.result, "unconfirmed");
  assert.doesNotMatch(keyLog(), /send-keys/);
});

void test("a terminal draft explains how to send again and gets no key", async (t) => {
  t.after(() => fake.reset());
  fake.reset({ pane: "──────\n❯ abc\n──────\n  ⏵⏵ bypass permissions on" });
  t.mock.method(
    sessionTools,
    "send",
    (card: Card, session: Session, text: string, kind: string) =>
      realSend(card, session, text, kind, { ...fastSend, readyMs: 0 }),
  );
  await assert.rejects(userSendInput(cardWith({}), "yes"), {
    status: 409,
    code: "session-state-refused",
    details: { reason: "Send or clear the draft in the terminal first." },
  });
  assert.doesNotMatch(keyLog(), /send-keys/);
});

for (const stream of [false, true]) {
  void test(stream ? "Claude queues" : "tmux types once", async (t) => {
    const card = {
      id: "card",
      activeSessionId: "s",
      sessions: [
        {
          id: "s",
          provider: "claude",
          state: "working",
          ...(stream ? { runtime: "stream" } : { tmuxSession: "pane" }),
        },
      ],
    } as unknown as Card;
    t.mock.method(getProvider("claude").pane, "captureForInput", () =>
      Promise.resolve({ pane: "ready" }),
    );
    const send = t.mock.method(sessionTools, "send", () =>
      Promise.resolve("confirmed"),
    );
    const write = t.mock.method(sessionTools, "sendStream", () =>
      Promise.resolve("queued"),
    );
    t.mock.method(sessionTools, "streamStatus", () => ({ requests: [] }));
    assert.equal(
      await userSendInput(card, "text", [], undefined, undefined, 0, "steer"),
      stream ? "queued" : "confirmed",
    );
    assert.equal(send.mock.callCount(), stream ? 0 : 1);
    assert.equal(write.mock.callCount(), stream ? 1 : 0);
  });
}

void test("a steer cannot bypass image refusal", async () => {
  const data = Buffer.from("89504e470d0a1a0a0101010101010101", "hex").toString(
    "base64",
  );
  await assert.rejects(
    checkedInput("x", [{ name: "x.png", data }], env.root, "stream", "codex"),
    /images|attachment/,
  );
});

async function fakeStream(
  t: TestContext,
  sessionId: string,
  providerId = "codex",
) {
  const { store } = await import("../../store/board.store.js");
  const stream = await import("./stream-session.js");
  await store.load();
  const ownerId = "owner";
  const card = cardWith(
    {
      id: sessionId,
      runtime: "stream",
      tmuxSession: undefined,
      provider: providerId,
    },
    { id: ownerId, activeSessionId: sessionId, sessionRuntime: "stream" },
  );
  setBoardRepository(
    fakeBoardRepository({
      messageQueue: () => store.messageQueue(),
      getCard: () => card,
      isStarting: () => false,
      setSessionStateIfSession: () => Promise.resolve(true),
    }),
  );
  const provider = lookupProvider(providerId);
  const done = () => Promise.resolve();
  const launch = { argv: [], env: {}, cwd: env.root };
  const costs: number[] = [];
  stream.setStreamOwner(sessionId.startsWith("chat:") ? "chat" : "review", {
    find: () => ({ provider: providerId, terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => Promise.resolve(launch),
    setModelChoice: done,
    setState: done,
    addCost: (_, __, cost) => {
      costs.push(cost);
      return done();
    },
    setContextMax: done,
  });
  const calls: string[] = [];
  const steers: string[] = [];
  let opening: Promise<void> | undefined;
  let end!: (cancelled?: boolean) => void;
  const open: typeof provider.open = (input) => {
    const child: ProviderSession = {
      nativeId: "thread",
      get canSteer() {
        return !opening;
      },
      async send(content) {
        calls.push(typeof content === "string" ? content : "files");
        await opening;
        return { turnId: "turn" };
      },
      steer: (id, text, finish) => {
        steers.push(text);
        calls.push(text);
        finish(id === "unread" ? "unknown" : "delivered");
      },
      close() {
        input.onExit?.({ code: 0, signal: null });
        return done();
      },
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      },
      configure: (options) => Promise.resolve(options),
      answer: done,
      terminal: () => null,
      history: () => Promise.resolve({ events: [], cursor: null }),
      cancel: () => Promise.resolve({ stopped: true, restoreText: null }),
    };
    end = (cancelled) => {
      if (cancelled)
        input.onEvent?.({
          type: "turn.started",
          source: "chat",
          turnId: "turn",
          sessionId,
          at: new Date().toISOString(),
          seq: 0,
        });
      input.onEvent?.({
        type: "turn.ended",
        turnId: "turn",
        status: cancelled ? "cancelled" : "completed",
        undelivered: cancelled ? true : undefined,
        code: cancelled ? "interrupted" : "success",
        costTotalUsd: 1,
        sessionId,
        at: new Date().toISOString(),
        seq: 1,
      });
    };
    input.onOpen?.(child);
    return Promise.resolve(child);
  };
  t.mock.method(provider, "open", open);
  t.after(async () => {
    try {
      await stream.stopStream(sessionId);
    } finally {
      setBoardRepository(repository);
    }
  });
  await stream.startStream(ownerId, sessionId, launch, "start");
  const status = () => stream.streamStatus(ownerId, sessionId);
  return {
    store,
    stream,
    ownerId,
    status,
    calls,
    steers,
    costs,
    end,
    pauseStart: () => {
      let release!: () => void;
      opening = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        opening = undefined;
        release();
      };
    },
  };
}

void test("a steered Codex chat file appears in history after delivery", async (t) => {
  const { getHistory } = await import("../../modules/providers/index.js");
  const { matchAttachments } =
    await import("../../modules/chat-attachments/index.js");
  const sessionId = "chat:attachment";
  const { ownerId, steers } = await fakeStream(t, sessionId);
  const root = workspace("steer");
  const result = await streamSendInput(
    { ownerId, sessionId, provider: "codex", root },
    "check",
    [{ name: "notes.txt", data: b64(Buffer.from("notes")) }],
    () => {},
    { id: "with-file", delivery: "steer" },
  );
  assert.equal(result, "delivered");
  assert.equal(steers.length, 1);
  const mapper = getHistory("codex").mapper({
    cwd: root,
    matchAttachments: (text, digests) =>
      matchAttachments(sessionId, text, digests),
  });
  const [event] = mapper.push(
    JSON.stringify({
      n: 1,
      at: new Date().toISOString(),
      chat: { op: "new", type: "user", id: "item", text: steers[0] },
    }),
  );
  assert.ok(event?.type === "user");
  assert.equal(event.text, "check");
  assert.deepEqual(
    event.attachments?.map((file) => file.name),
    ["notes.txt"],
  );
});

void test("cards and reviews queue", async (t) => {
  for (const [provider, owner, steersTurn] of [
    ["codex", "card", false],
    ["codex", "review", false],
    ["claude", "card", false],
    ["claude", "review", false],
    ["claude", "chat", false],
    ["codex", "chat", true],
  ] as const) {
    await t.test(provider + " " + owner, async (sub) => {
      const id = provider + "-" + owner;
      const sessionId = owner === "card" ? id : owner + ":" + id;
      const { ownerId, status, steers, calls } = await fakeStream(
        sub,
        sessionId,
        provider,
      );
      const result = await streamSendInput(
        { ownerId, sessionId, provider, root: env.root },
        "follow up",
        [],
        () => {},
        { id, delivery: "steer" },
      );
      assert.equal(
        status().canSteer,
        provider === "codex" ? steersTurn : undefined,
      );
      assert.equal(result, steersTurn ? "delivered" : "waiting");
      assert.equal(status().queued, steersTurn ? 0 : 1);
      assert.deepEqual(steers, steersTurn ? ["follow up"] : []);
      assert.deepEqual(calls, steersTurn ? ["start", "follow up"] : ["start"]);
    });
  }
});

void test("Stop keeps late uploads and cancelled starts in the composer", async (t) => {
  const queue = await import("../../modules/chat-queue/index.js");
  for (const scenario of ["upload", "cancelled start", "cancelled queue"]) {
    await t.test(scenario, async (sub) => {
      const sessionId = "review:stop-" + scenario;
      const { store, stream, ownerId, status, calls, end, pauseStart } =
        await fakeStream(sub, sessionId);
      const text = "follow up";
      const arrival = queue.stopCount();
      const send = () =>
        streamSendInput(
          { ownerId, sessionId, provider: "codex", root: env.root },
          text,
          [],
          () => {},
          {
            id: scenario,
            delivery: "queue",
            arrival,
          },
        );
      if (scenario === "upload") {
        const records = store.messageQueue().records;
        assert.ok(records);
        const save = sub.mock.method(records, "save", () => {
          throw new Error("write failed");
        });
        assert.throws(
          () => stream.holdStream(ownerId, sessionId, "hold"),
          /write failed/,
        );
        save.mock.restore();
        end();
        assert.equal(await send(), "held");
        assert.equal(records.find(scenario)?.holdId, "hold");
      } else {
        end();
        const release = pauseStart();
        if (scenario === "cancelled start")
          await stream.sendStream(ownerId, sessionId, text, false, text);
        else await send();
        await new Promise<void>((resolve) => setImmediate(resolve));
        await stream.interruptStreamTurn(ownerId, sessionId);
        end(true);
        release();
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(status().queued, 0);
      assert.doesNotMatch(status().notice ?? "", /follow up/);
      assert.equal(status().unsent, text);
      assert.deepEqual(
        calls,
        scenario === "upload" ? ["start"] : ["start", text],
      );
    });
  }
});

void test("chat steers share one cost and retain lost text", async (t) => {
  const sessionId = "chat:steer";
  const { store, stream, ownerId, status, calls, costs, end, pauseStart } =
    await fakeStream(t, sessionId);
  assert.equal(status().canSteer, true);
  assert.equal(status().provider, "codex");
  const send = (id: string) =>
    streamSendInput(
      { ownerId, sessionId, provider: "codex", root: env.root },
      id,
      [],
      () => {},
      { id, delivery: "steer" },
    );
  assert.equal(await send("seen"), "delivered");
  assert.equal(await send("seen"), "delivered");
  assert.equal(await send("unread"), "failed");
  const { stopCount } = await import("../../modules/chat-queue/index.js");
  const arrival = stopCount();
  await stream.interruptStreamTurn(ownerId, sessionId);
  assert.equal(status().canSteer, false);
  await assert.rejects(send("after-stop"), { code: "steer-refused" });
  end();
  await t.test(
    "a steer received before Stop cannot start a later turn",
    async () => {
      await assert.rejects(
        streamSendInput(
          { ownerId, sessionId, provider: "codex", root: env.root },
          "late",
          [],
          () => {},
          { id: "late", delivery: "steer", arrival },
        ),
        { code: "steer-refused" },
      );
    },
  );
  assert.deepEqual(costs, [1]);
  assert.equal(status().queued, 0);
  assert.deepEqual(calls, ["start", "seen", "unread"]);
  const unread = store.messageQueue().records?.find("unread");
  assert.equal(unread?.reason, "steer-unknown");
  assert.equal(unread?.text, "unread");
  assert.equal(await send("unread"), "failed");

  const release = pauseStart();
  await t.test("a steer after turn end starts a normal turn", async () => {
    assert.equal(await send("next"), "waiting");
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ["start", "seen", "unread", "next"]);
  });
  await t.test("a steer during turn/start waits", async () => {
    assert.equal(status().canSteer, false);
    assert.equal(await send("early"), "waiting");
    assert.equal(status().queued, 1);
    assert.equal(calls.length, 4);
  });
  release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await t.test("missing delivery during a running turn queues", async () => {
    assert.equal(status().canSteer, true);
    const result = await streamSendInput(
      { ownerId, sessionId, provider: "codex", root: env.root },
      "plain",
      [],
      () => {},
      { id: "plain" },
    );
    assert.equal(result, "waiting");
    assert.equal(status().queued, 2);
    assert.equal(calls.length, 4);
  });
});

test("a stream names images outside either inline limit by path", async () => {
  const root = workspace("inline");
  const image = Buffer.alloc(5 * 1024 * 1024 + 1);
  PNG.copy(image);
  const data = b64(image.subarray(0, -1));
  await userSendInput(streamCard({ workspacePath: root }), "", [
    { name: "large.png", data: b64(image) },
    { name: "a.png", data },
    { name: "b.png", data },
    { name: "extra.png", data: b64(PNG) },
  ]);
  assert.ok(Array.isArray(streamContent));
  assert.equal(streamContent.length, 3);
  assert.match(JSON.stringify(streamContent[0]), /large.png.*extra.png/);
});
