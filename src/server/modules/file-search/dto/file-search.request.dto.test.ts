import test from "node:test";
import assert from "node:assert/strict";
import { fileQuerySchema } from "./file-search.request.dto.js";
test("query accepts 256 units", () =>
  assert.ok(fileQuerySchema.safeParse({ q: "x".repeat(256) }).success));
for (const query of [{ root: "other" }, { q: ["x"] }, { q: "x".repeat(257) }]) {
  test(`rejects ${JSON.stringify(query).slice(0, 20)}`, () =>
    assert.equal(
      fileQuerySchema.safeParse(query).error?.issues[0]?.message,
      "invalid-file-query",
    ));
}
