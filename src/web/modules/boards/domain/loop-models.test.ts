import assert from "node:assert/strict";
import { test } from "node:test";
import {
  loopModelOptions,
  loopModelValue,
  SESSION_SETTINGS,
  storedLoopModel,
} from "./loop-models.js";

test("the loop model list starts with Session settings, then each model at high and max effort", () => {
  const options = loopModelOptions();
  assert.deepEqual(options[0], {
    value: SESSION_SETTINGS,
    label: "Session settings",
  });
  assert.equal(options.length, 9);
  assert.deepEqual(options[1], {
    value: "claude-opus-5-5:high",
    label: "Opus 5.5, high effort",
  });
  assert.deepEqual(options[5], {
    value: "claude-fable-5-2:high",
    label: "Fable 5.2, high effort",
  });
  assert.deepEqual(options[6], {
    value: "claude-fable-5-2:max",
    label: "Fable 5.2, max effort",
  });
  assert.deepEqual(options[8], {
    value: "claude-fable-5-1:max",
    label: "Fable 5.1, max effort",
  });
});

test("the loop model maps between the stored value and the select value", () => {
  assert.equal(loopModelValue(null), SESSION_SETTINGS);
  assert.equal(storedLoopModel(SESSION_SETTINGS), null);
  assert.equal(storedLoopModel("claude-opus-5-5:max"), "claude-opus-5-5:max");
  assert.equal(loopModelValue("claude-opus-5-5:max"), "claude-opus-5-5:max");
});
