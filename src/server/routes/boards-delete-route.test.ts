import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { isolateEnv } from "../test-support/fixtures.js";
import { parseBoardKey } from "../../shared/board-key.js";
import type {
  BoardDeletePreview,
  BoardDeleteResult,
  BoardKey,
} from "../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { boardsRouter } = await import("./boards.route.js");
await store.load();

const app = express();
app.use("/api", express.json(), boardsRouter);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

after(() => {
  server.close();
  env.cleanup();
});

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

/** Make an archived board with one card whose stopped session owns a plain folder; return the folder. */
async function archivedBoardWithFolder(value: string): Promise<string> {
  const k = parseBoardKey(value) as BoardKey;
  await store.createBoard({
    key: k,
    name: value,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: ["TM"],
  });
  const card = await store.createLocalCard(k, "x", "");
  const folder = path.join(env.root, `${value.toLowerCase()}-ws`);
  fs.mkdirSync(folder);
  await store.completeStart(card.id, undefined, {
    workspacePath: folder,
    branch: path.basename(folder),
  });
  await store.setBoardArchived(k, true);
  return folder;
}

void test("the preview answers 200 with the card count, the folders and the team keys", async () => {
  const folder = await archivedBoardWithFolder("PREV");
  const res = await call("GET", "/boards/PREV/delete-preview");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.preview as BoardDeletePreview, {
    key: "PREV",
    name: "PREV",
    cardCount: 1,
    workspaceFolders: [folder],
    linearTeamKeys: ["TM"],
  });
  const unknown = await call("GET", "/boards/ZZZZ/delete-preview");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, "unknown-board");
});

void test("a bodyless delete keeps the folders and answers the result; a second delete is 404", async () => {
  const folder = await archivedBoardWithFolder("GONE");
  const res = await call("DELETE", "/boards/GONE");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.result as BoardDeleteResult, {
    key: "GONE",
    deletedCards: 1,
    removedFolders: [],
  });
  assert.ok(fs.existsSync(folder));
  const again = await call("DELETE", "/boards/GONE", {
    deleteWorkspaceFolders: false,
  });
  assert.equal(again.status, 404);
  assert.equal(again.body.code, "unknown-board");
});

void test("a delete with the folder option removes a folder that holds no repository", async () => {
  const folder = await archivedBoardWithFolder("WIPE");
  const res = await call("DELETE", "/boards/WIPE", {
    deleteWorkspaceFolders: true,
  });
  assert.equal(res.status, 200);
  assert.deepEqual((res.body.result as BoardDeleteResult).removedFolders, [
    folder,
  ]);
  assert.equal(fs.existsSync(folder), false);
});

void test("a bad body is 400, the default board and an open board are 409 with their codes", async () => {
  const bad = await call("DELETE", "/boards/PREV", {
    deleteWorkspaceFolders: "yes",
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "invalid-delete-workspace-folders");
  const lb = await call("DELETE", "/boards/LOCAL");
  assert.equal(lb.status, 409);
  assert.equal(lb.body.code, "default-board");
  const OPEN = parseBoardKey("OPEN") as BoardKey;
  await store.createBoard({
    key: OPEN,
    name: "Open",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  const open = await call("DELETE", "/boards/OPEN");
  assert.equal(open.status, 409);
  assert.equal(open.body.code, "board-not-archived");
  assert.equal(open.body.error, "Archive the board before you delete it.");
});
