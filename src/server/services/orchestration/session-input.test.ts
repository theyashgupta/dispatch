import test from "node:test";
import assert from "node:assert/strict";
import type { Card, Session } from "../../../shared/types.js";
import { sessionTools, userSendInput } from "./session-input.js";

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
sessionTools.sendStream = (_cardId, sessionId, text) => {
  streamSends.push(`${sessionId}:${text}`);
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
  for (const text of ["", "  ", "/clear", "! rm", "@file"]) {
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
  await refusedWith(userSendInput(streamCard(), "/clear"), "invalid-text");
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
