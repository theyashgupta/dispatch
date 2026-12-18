import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import type { Card, Session } from "../../../shared/types.js";
import {
  lastChatSend,
  sessionTools,
  streamSendInput,
  userSendInput,
  withCardBusy,
} from "./session-input.js";
import { TERMINAL_ONLY_REASON } from "../../../shared/chat-commands.js";

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "input-home-"));
fs.mkdirSync(path.join(fakeHome, ".claude/commands"), { recursive: true });
fs.writeFileSync(
  path.join(fakeHome, ".claude/commands/pr.md"),
  "---\ndescription: Open a pull request\n---\n",
);
process.env.HOME = fakeHome;
after(() => fs.rmSync(fakeHome, { recursive: true, force: true }));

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

/** A fresh workspace folder for one test. */
function workspace(name: string): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  return dir;
}

void test("a terminal reply saves every attachment and names the paths on one line", async () => {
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
  assert.match(sends[0] ?? "", /^user_input:look here Attached files: \//);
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
  assert.deepEqual(uploadsOf(root).length, 1);
  const [saved] = uploadsOf(root);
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
  const big = "A".repeat(Math.ceil((5 * 1024 * 1024) / 3) * 4 + 4);
  const four = b64(Buffer.alloc(4 * 1024 * 1024, 0x61));
  const cases: [unknown[], string, string | undefined][] = [
    [
      Array.from({ length: 6 }, () => ({ name: "a.txt", data: "YQ==" })),
      "count",
      undefined,
    ],
    [[{ name: "huge.txt", data: big }], "size", "huge.txt"],
    [[{ name: "bad.txt", data: "not base64!" }], "encoding", "bad.txt"],
    [
      [
        { name: "one.txt", data: four },
        { name: "two.txt", data: four },
        { name: "three.txt", data: four },
      ],
      "total",
      "three.txt",
    ],
    [
      [{ name: "evil.png", data: b64(Buffer.from([0, 1, 2, 3])) }],
      "type",
      "evil.png",
    ],
    [[{ name: "empty.txt", data: "" }], "type", "empty.txt"],
  ];
  for (const [files, rule, file] of cases) {
    await assert.rejects(
      userSendInput(card, "x", files as { name: string; data: string }[]),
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
  const target = { ownerId: "chat-1", sessionId: "k1", root: folder };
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
