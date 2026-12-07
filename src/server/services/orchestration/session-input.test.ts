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
