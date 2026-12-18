import test, { after } from "node:test";
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { UPDATE_MARKER_PATH, UPDATE_OUTCOME_PATH } = await import("./index.js");

test("the watcher shares the isolated data folder", () => {
  assert.notEqual(UPDATE_MARKER_PATH, UPDATE_OUTCOME_PATH);
  for (const file of [UPDATE_MARKER_PATH, UPDATE_OUTCOME_PATH])
    assert.equal(dirname(file), env.dispatchDir);
});
