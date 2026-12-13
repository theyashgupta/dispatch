import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../../test-support/fixtures.js";
import type { BoardKey } from "../../../../shared/types.js";
import type { ChatRow } from "./chats.schema.js";

const env = isolateEnv();
const { store } = await import("../../../store/board.store.js");
const {
  boardFolders,
  deleteChatRow,
  getBoardRow,
  getCardRow,
  getChatRow,
  listBoardRows,
  listChatRows,
  putChatRow,
} = await import("./chats.repository.js");
const { DEFAULT_BOARD_KEY } = await import("../../../../shared/board-key.js");
await store.load();
after(() => env.cleanup());

const ROW: ChatRow = {
  id: "1b4e28ba-2fa1-4d2b-8f5c-3c1b6a9e0d11",
  title: "Hello",
  folder: "/tmp",
  scratch: true,
  permissionMode: "ask",
  state: "idle",
  turnLost: false,
  cost: 0,
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
  lastMessageAt: "2026-12-12T00:00:00.000Z",
};

test("a put row reads back by id and in the list, and a second put replaces it", async () => {
  assert.equal(getChatRow(ROW.id), undefined);
  await putChatRow(ROW);
  assert.deepEqual(getChatRow(ROW.id), ROW);
  await putChatRow({ ...ROW, title: "Renamed", cost: 1.5 });
  assert.deepEqual(listChatRows(), [{ ...ROW, title: "Renamed", cost: 1.5 }]);
});

test("a delete queued after a put removes the row, and a delete of a missing id is no error", async () => {
  const id = "2b4e28ba-2fa1-4d2b-8f5c-3c1b6a9e0d12";
  void putChatRow({ ...ROW, id });
  await deleteChatRow(id);
  assert.equal(getChatRow(id), undefined);
  await deleteChatRow(id);
  assert.equal(
    listChatRows().some((r) => r.id === id),
    false,
  );
});

test("the board reads answer the boards and the stored folders of a board", async () => {
  await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, "/work/repo");
  assert.deepEqual(boardFolders(DEFAULT_BOARD_KEY), ["/work/repo"]);
  assert.deepEqual(listBoardRows(), store.listBoards());
});

test("one board and one card read by key and id, and an unknown key or id reads undefined", async () => {
  assert.deepEqual(
    getBoardRow(DEFAULT_BOARD_KEY),
    store.getBoard(DEFAULT_BOARD_KEY),
  );
  assert.equal(getBoardRow("NOPE" as BoardKey), undefined);
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "T", "D");
  assert.equal(getCardRow(card.id)?.title, "T");
  assert.equal(getCardRow("local-404"), undefined);
});

test("the card link fields of a chat row read back with no migration", async () => {
  const row = { ...ROW, fromCardId: "local-1", ticketIds: ["a", "b"] };
  await putChatRow(row);
  assert.deepEqual(getChatRow(ROW.id), row);
});
