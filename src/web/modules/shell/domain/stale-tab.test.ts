import assert from "node:assert/strict";
import { test } from "node:test";

import { staleTabAction } from "./stale-tab.js";
test("only an unguarded stale tab reloads", () => {
  const safe = { stale: true, draft: false, dialog: false, reloaded: false };
  assert.equal(staleTabAction(safe), "reload");
  assert.equal(staleTabAction({ ...safe, stale: false }), "none");
  for (const key of ["draft", "dialog", "reloaded"])
    assert.equal(staleTabAction({ ...safe, [key]: true }), "bar");
});
