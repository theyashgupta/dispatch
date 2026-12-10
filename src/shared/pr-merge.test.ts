import assert from "node:assert/strict";
import { test } from "node:test";
import { MERGE_CHECKING, mergeBlockReason } from "./pr-merge.js";

test("clean, unstable and has_hooks merge; every other state names its reason", () => {
  for (const state of ["clean", "unstable", "has_hooks"]) {
    assert.equal(mergeBlockReason(state), null, state);
  }
  assert.match(mergeBlockReason("dirty")!, /conflicts/);
  assert.match(mergeBlockReason("blocked")!, /required review/);
  assert.match(mergeBlockReason("behind")!, /behind/);
  assert.match(mergeBlockReason("draft")!, /draft/);
  assert.equal(mergeBlockReason("unknown"), MERGE_CHECKING);
  assert.equal(mergeBlockReason(null), MERGE_CHECKING);
  assert.match(mergeBlockReason("odd")!, /odd/);
});
