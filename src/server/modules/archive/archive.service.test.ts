import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { ArchivedGroup, Board, Card } from "../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { BoardNotFoundError } = await import("../../shared/errors/index.js");
const { deleteBlockedReason, listArchived, restoreArchived } =
  await import("./archive.service.js");

const row: ArchivedGroup = {
  id: "GROUP-1",
  identifier: "GROUP-1",
  title: "group",
  archivedAt: "2026-12-01T00:00:00.000Z",
  destination: "todo",
  card: { id: "GROUP-1" } as Card,
  members: [{ id: "LOCAL-1", identifier: "LOCAL-1" }],
  deleteBlocked: "repo: 1 uncommitted change",
};
const listed: string[] = [];
const restored = { ok: false, status: 409, reason: "LOCAL-1 moved" } as const;
setBoardRepository(
  fakeBoardRepository({
    getBoard: (key) =>
      key === DEFAULT_BOARD_KEY ? ({ key } as Board) : undefined,
    listArchive: (board) => {
      listed.push(board);
      return [row];
    },
    restoreGroup: () => Promise.resolve(restored),
    getArchived: (id) => (id === row.id ? row : undefined),
  }),
);
after(() => env.cleanup());

test("listArchived reads the default board and strips the card snapshot", () => {
  listed.length = 0;
  assert.deepEqual(listArchived(undefined), [
    {
      id: "GROUP-1",
      identifier: "GROUP-1",
      title: "group",
      archivedAt: "2026-12-01T00:00:00.000Z",
      destination: "todo",
      members: [{ id: "LOCAL-1", identifier: "LOCAL-1" }],
      deleteBlocked: "repo: 1 uncommitted change",
    },
  ]);
  assert.deepEqual(listed, [DEFAULT_BOARD_KEY]);
});

test("listArchived throws unknown-board for a board that does not exist and reads no rows", () => {
  listed.length = 0;
  assert.throws(
    () => listArchived("NOPE" as typeof DEFAULT_BOARD_KEY),
    (err: unknown) =>
      err instanceof BoardNotFoundError && err.code === "unknown-board",
  );
  assert.deepEqual(listed, []);
});

test("restoreArchived returns the store result unchanged", async () => {
  assert.equal(await restoreArchived("GROUP-1"), restored);
});

test("deleteBlockedReason reads the recorded reason, or undefined for an unknown row", () => {
  assert.equal(deleteBlockedReason("GROUP-1"), "repo: 1 uncommitted change");
  assert.equal(deleteBlockedReason("GROUP-none"), undefined);
});
