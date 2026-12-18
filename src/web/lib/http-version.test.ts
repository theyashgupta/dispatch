import assert from "node:assert/strict";
import { test } from "node:test";

import {
  noteServerVersion,
  staleVersion,
  subscribeVersion,
} from "./http-version.js";
test("the first version stays the baseline across missing and repeated values", () => {
  let changes = 0;
  const stop = subscribeVersion(() => changes++);
  noteServerVersion(null);
  noteServerVersion("1");
  assert.equal(staleVersion(), null);
  noteServerVersion("2");
  noteServerVersion(null);
  noteServerVersion("2");
  assert.equal(staleVersion(), "2");
  assert.equal(changes, 1);
  stop();
  noteServerVersion("1");
  assert.equal(staleVersion(), null);
  assert.equal(changes, 1);
});
