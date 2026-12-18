import test from "node:test";
import assert from "node:assert/strict";
import {
  compareVersions,
  restartFeature,
  PROCESS_FEATURES,
} from "./server-version.js";

test("only older processes need the first missing feature", () => {
  assert.ok(compareVersions("4.10.0", "4.9.0") > 0);
  for (const version of [undefined, "4.17.0"]) {
    assert.equal(restartFeature(version, "tmux"), PROCESS_FEATURES[0]?.label);
    assert.equal(restartFeature(version, "stream"), null);
  }
  assert.equal(restartFeature("4.18.0", "tmux"), null);
});
