import test from "node:test";
import assert from "node:assert/strict";
import { codexStatusQuerySchema } from "./codex.request.dto.js";

test("codexStatusQuerySchema accepts no refresh and refresh=1", () => {
  assert.deepEqual(codexStatusQuerySchema.parse({}), {});
  assert.deepEqual(codexStatusQuerySchema.parse({ refresh: "1" }), {
    refresh: "1",
  });
});

test("codexStatusQuerySchema rejects another refresh value with invalid-refresh", () => {
  const result = codexStatusQuerySchema.safeParse({ refresh: "true" });
  assert.equal(result.success, false);
  assert.equal(result.error?.issues[0]?.message, "invalid-refresh");
});
