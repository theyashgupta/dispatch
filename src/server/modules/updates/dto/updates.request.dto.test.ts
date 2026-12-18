import test from "node:test";
import assert from "node:assert/strict";
import { updateModeBodySchema } from "./index.js";

test("only supported update modes are accepted", () => {
  for (const updateMode of ["tell", "idle", "off"])
    assert.deepEqual(updateModeBodySchema.parse({ updateMode }), {
      updateMode,
    });
  for (const body of [null, {}, { updateMode: "auto" }]) {
    assert.equal(
      updateModeBodySchema.safeParse(body).error?.issues[0]?.message,
      "invalid-update-mode",
    );
  }
});
