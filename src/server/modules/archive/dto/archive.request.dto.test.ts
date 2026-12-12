import test from "node:test";
import assert from "node:assert/strict";
import {
  INVALID_BOARD,
  archiveListQuerySchema,
} from "./archive.request.dto.js";

test("archiveListQuerySchema accepts no board and a well-formed board key", () => {
  assert.deepEqual(archiveListQuerySchema.parse({}), {});
  assert.deepEqual(archiveListQuerySchema.parse({ board: "ACME" }), {
    board: "ACME",
  });
});

test("archiveListQuerySchema fails with invalid-board for a malformed, repeated or non-text board", () => {
  for (const board of [
    "bad key",
    "acme",
    "A",
    "TOOLONGKEY",
    ["ACME", "ACME"],
    5,
  ]) {
    const parsed = archiveListQuerySchema.safeParse({ board });
    assert.equal(parsed.success, false, JSON.stringify(board));
    assert.equal(parsed.error?.issues[0]?.message, INVALID_BOARD);
  }
});
