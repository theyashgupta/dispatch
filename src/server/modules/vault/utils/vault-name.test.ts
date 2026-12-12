import assert from "node:assert/strict";
import { test } from "node:test";
import { VAULT_NAME_RE } from "./vault-name.js";

test("VAULT_NAME_RE accepts env-var names", () => {
  for (const name of ["A", "_A", "LINEAR_API_KEY", "K9"]) {
    assert.ok(VAULT_NAME_RE.test(name), name);
  }
});

test("VAULT_NAME_RE refuses lower case, a leading digit, '=', space and newline", () => {
  for (const name of ["", "a", "1A", "A-B", "A=B", "A B", "A\nB", "Ä"]) {
    assert.ok(!VAULT_NAME_RE.test(name), JSON.stringify(name));
  }
});
