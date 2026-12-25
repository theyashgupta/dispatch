import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card } from "../../shared/types.js";
import { fakeBoardRepository, fakeChatTable } from "./fake-board-repository.js";
import type { ChatRow } from "../store/board-db.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

test("the chat table fake keeps a put row after the write settles", async () => {
  const table = fakeChatTable();
  const row = { id: "x", title: "t" } as ChatRow;
  const write = table.putChat(row);
  assert.equal(table.getChat("x"), undefined);
  await write;
  assert.deepEqual(table.getChat("x"), row);
  assert.deepEqual(table.listChats(), [row]);
  assert.equal(table.writes.length, 1);
});

test("an overridden member is used", () => {
  const card = { id: "c1" } as Card;
  const repo = fakeBoardRepository({
    getCard: (id) => (id === "c1" ? card : undefined),
  });
  assert.equal(repo.getCard("c1"), card);
  assert.equal(repo.getCard("nope"), undefined);
});

test("a member that is not faked throws with its name when called", () => {
  const repo = fakeBoardRepository({ getCard: () => undefined });
  assert.throws(() => repo.listCards(ALL_BOARDS), {
    message: "fakeBoardRepository: listCards is not faked",
  });
  assert.throws(() => repo.setSyncing("c1", true), {
    message: "fakeBoardRepository: setSyncing is not faked",
  });
});

test("awaiting the fake resolves and a symbol key reads as undefined", async () => {
  const repo = fakeBoardRepository({});
  assert.equal(Reflect.get(repo, "then"), undefined);
  assert.equal(await Promise.resolve(repo), repo);
  assert.equal(Reflect.get(repo, Symbol.iterator), undefined);
});

test("a stream write with clearHeld off retains earlier messages in the fake", () => {
  const queue = fakeBoardRepository({}).messageQueue();
  const input = {
    ownerId: "card",
    sessionId: "session",
    id: "one",
    text: "Keep this",
    system: false,
    state: "waiting" as const,
    files: [],
  };
  queue.addMessage(input);
  queue.dropMessages("session", ["one"], true);
  queue.addMessage({ ...input, id: "two", clearHeld: false });
  assert.equal(queue.unsentText("session"), input.text);
});
