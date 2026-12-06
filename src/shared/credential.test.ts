import assert from "node:assert/strict";
import { test } from "node:test";
import { TOKEN_SHAPE } from "./credential.js";

test("TOKEN_SHAPE refuses spaces, control and non-ASCII characters", () => {
  assert.equal(TOKEN_SHAPE.test("tok-1-a_B"), true);
  for (const bad of ["", "tok 1", "tok\u00001", "tok-é"]) {
    assert.equal(TOKEN_SHAPE.test(bad), false);
  }
});
