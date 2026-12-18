import assert from "node:assert/strict";
import { test } from "node:test";

import { idleReason } from "./update-mode.js";
test("only a global service supports idle updates", () => {
  assert.equal(idleReason("global", true), null);
  assert.match(idleReason("global", false) ?? "", /service/);
  for (const mode of ["npx", "local"] as const)
    assert.match(idleReason(mode, true) ?? "", /global/);
});
