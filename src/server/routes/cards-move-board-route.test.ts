import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";
import type { BoardKey } from "../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { cardsRouter } = await import("./cards.route.js");
const { httpErrorHandler } = await import("../shared/http/index.js");
const { canonicalCardParam } = await import("./parse-input.js");
await store.load();

const ACME = parseBoardKey("ACME") as BoardKey;
await store.createBoard({
  key: ACME,
  name: "Acme",
  workspaceRoot: null,
  repositories: [],
  linearTeamKeys: [],
});

const app = express();
app.use("/api", express.json(), cardsRouter, httpErrorHandler);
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
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
  };
}

void test("a move answers 200 with the redacted card on the target board", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "route", "");
  const old = card.identifier;
  await store.completeStart(card.id, undefined, {
    workspacePath: "/sessions/route",
    branch: old,
  });
  const res = await call("POST", `/cards/${old}/move-board`, { board: "ACME" });
  assert.equal(res.status, 200);
  const moved = res.body.card as {
    id: string;
    boardKey: string;
    formerIdentifiers: string[];
    sessions?: unknown;
  };
  assert.equal(moved.id, card.id);
  assert.equal(moved.boardKey, "ACME");
  assert.deepEqual(moved.formerIdentifiers, [old]);
  assert.equal(moved.sessions, undefined);
});

void test("a former or a new identifier reaches the real card on a reading and a mutating route", async () => {
  const card = await store.createLocalCard(ACME, "alias", "");
  const first = card.identifier;
  const second = (
    (await call("POST", `/cards/${card.id}/move-board`, { board: "LOCAL" }))
      .body.card as { identifier: string }
  ).identifier;
  const read = await call("GET", `/cards/${second}`);
  assert.equal(read.status, 200);
  assert.equal((read.body.card as { id: string }).id, card.id);
  const back = await call("POST", `/cards/${second}/move-board`, {
    board: "ACME",
  });
  assert.equal(back.status, 200);
  assert.equal(store.getCard(card.id)?.boardKey, "ACME");
  assert.deepEqual(store.getCard(card.id)?.formerIdentifiers, [first, second]);
  const moved = await call("POST", `/cards/${second}/move`, {
    column: "parked",
  });
  assert.equal(moved.status, 204);
  assert.equal(store.getCard(card.id)?.column, "parked");
});

void test("the session routers' param handler rewrites an alias to the card id and keeps an unknown id", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "param", "");
  const old = card.identifier;
  const moved = await store.moveCardToBoard(card.id, ACME);
  assert.ok(moved.ok);
  for (const alias of [old, moved.card.identifier, "NOPE-7"]) {
    const req = { params: { cardId: alias } };
    let called = false;
    canonicalCardParam(
      req as never,
      {} as never,
      () => {
        called = true;
      },
      alias,
      "cardId",
    );
    assert.ok(called);
    assert.equal(req.params.cardId, alias === "NOPE-7" ? "NOPE-7" : card.id);
  }
});

void test("a bad body is 400, an unknown board 404, a refusal 409 with its code, an unknown card 400", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "errors", "");
  const bad = await call("POST", `/cards/${card.id}/move-board`, {
    board: "acme!",
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "invalid-board");
  const missing = await call("POST", `/cards/${card.id}/move-board`, {});
  assert.equal(missing.status, 400);
  const unknown = await call("POST", `/cards/${card.id}/move-board`, {
    board: "ZZZZ",
  });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, "unknown-board");
  const same = await call("POST", `/cards/${card.id}/move-board`, {
    board: "LOCAL",
  });
  assert.equal(same.status, 409);
  assert.equal(same.body.code, "same-board");
  assert.equal(typeof same.body.error, "string");
  const nope = await call("POST", "/cards/NOPE-1/move-board", {
    board: "ACME",
  });
  assert.equal(nope.status, 400);
  assert.equal(nope.body.error, "unknown card id: NOPE-1");
});
