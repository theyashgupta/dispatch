import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../../shared/board-key.js";
import type { BoardKey } from "../../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { moveCardToBoard } = await import("./card-board-move.js");
const { HttpError } = await import("../../shared/errors/index.js");
await store.load();

after(() => env.cleanup());

const ACME = parseBoardKey("ACME") as BoardKey;
const SHUT = parseBoardKey("SHUT") as BoardKey;
for (const k of [ACME, SHUT]) {
  await store.createBoard({
    key: k,
    name: k,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
}
await store.setBoardArchived(SHUT, true);

async function refused(
  id: string,
  board: BoardKey,
): Promise<{ status: number; code: string; variant: unknown }> {
  try {
    await moveCardToBoard(id, board);
  } catch (err) {
    assert.ok(err instanceof HttpError);
    return { status: err.status, code: err.code, variant: err.details?.code };
  }
  assert.fail("the move did not refuse");
}

void test("a move answers the moved card on the target board", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "go", "");
  const old = card.identifier;
  const moved = await moveCardToBoard(old, ACME);
  assert.equal(moved.id, card.id);
  assert.equal(moved.boardKey, ACME);
  assert.deepEqual(moved.formerIdentifiers, [old]);
});

void test("each refusal maps to its typed error, status and one-sentence copy", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "stay", "");
  assert.deepEqual(await refused("NOPE-1", ACME), {
    status: 400,
    code: "unknown card id: NOPE-1",
    variant: undefined,
  });
  assert.deepEqual(await refused(card.id, parseBoardKey("ZZZZ")!), {
    status: 404,
    code: "unknown-board",
    variant: "unknown-board",
  });
  const same = await refused(card.id, DEFAULT_BOARD_KEY);
  assert.equal(same.status, 409);
  assert.equal(same.variant, "same-board");
  const archived = await refused(card.id, SHUT);
  assert.equal(archived.status, 409);
  assert.equal(archived.variant, "board-archived");
  assert.match(archived.code, /^[A-Z][^.]*\.$/);

  const blocker = await store.createLocalCard(DEFAULT_BOARD_KEY, "b", "");
  await store.setBlockedBy(card.id, [blocker.id]);
  const blocked = await refused(blocker.id, ACME);
  assert.equal(blocked.variant, "blocked-links");
  assert.equal(
    blocked.code,
    "Remove all blocked-by links to and from this card before you move it.",
  );
});
