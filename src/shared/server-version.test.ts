import test from "node:test";
import assert from "node:assert/strict";
import {
  sessionAgentLabel,
  compareVersions,
  restartFeature,
  PROCESS_FEATURES,
} from "./server-version.js";

test("a session uses its launch label or the generic fallback", () => {
  assert.equal(sessionAgentLabel(" Claude "), "Claude");
  assert.equal(sessionAgentLabel(" "), "Agent");
  assert.equal(sessionAgentLabel(undefined), "Agent");
});

test("only older processes need the first missing feature", () => {
  assert.ok(compareVersions("4.10.0", "4.9.0") > 0);
  for (const version of [undefined, "4.17.0"]) {
    assert.equal(restartFeature(version, "tmux"), PROCESS_FEATURES[0]?.label);
    assert.equal(restartFeature(version, "stream"), null);
  }
  assert.equal(restartFeature("4.18.0", "tmux"), null);
});

test("A caller can select the label for a session with no name", () => {
  assert.equal(sessionAgentLabel("  ", "Claude"), "Claude");
  assert.equal(sessionAgentLabel(" Helper ", "Claude"), "Helper");
});
