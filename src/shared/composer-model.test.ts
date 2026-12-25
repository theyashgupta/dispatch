import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_EFFORTS } from "./session-model.js";
import {
  modelDisabledReason,
  modelEfforts,
  modelFailureCopy,
  modelLockNote,
  modelResultCopy,
} from "./composer-model.js";
import { PAUSED_REASON, REQUEST_OPEN_REASON } from "./composer-state.js";

const OPTIONS = [
  { value: "opus", label: "Opus 5.5", efforts: ["low", "high", "turbo"] },
  { value: "haiku", label: "Haiku 5.5", efforts: [] },
];

const TURN_RUNNING_REASON =
  "Claude is working. Change the model after this turn.";

test("modelEfforts keeps only levels the CLI accepts", () => {
  assert.deepEqual(
    modelEfforts({ model: "opus", options: OPTIONS }).map((e) => e.value),
    ["low", "high"],
  );
  assert.deepEqual(modelEfforts({ model: "haiku", options: OPTIONS }), []);
});

test("modelEfforts offers every level for a model missing from the options", () => {
  for (const model of [null, "other"]) {
    assert.deepEqual(
      modelEfforts({ model, options: OPTIONS }).map((e) => e.value),
      [...SESSION_EFFORTS],
    );
  }
});

test("modelDisabledReason puts the composer reason before a running turn", () => {
  const idle = { turnRunning: false, busy: false };
  assert.equal(
    modelDisabledReason({ composer: { enabled: true }, ...idle }),
    null,
  );
  assert.equal(
    modelDisabledReason({
      composer: { enabled: false, reason: "Paused" },
      turnRunning: true,
      busy: true,
    }),
    "Paused",
  );
  assert.equal(
    modelDisabledReason({ composer: { enabled: true }, ...idle, busy: true }),
    TURN_RUNNING_REASON,
  );
  assert.equal(
    modelDisabledReason({
      composer: { enabled: true },
      ...idle,
      turnRunning: true,
    }),
    TURN_RUNNING_REASON,
  );
});

test("modelLockNote drops only the open request reason", () => {
  assert.equal(modelLockNote(REQUEST_OPEN_REASON), null);
  assert.equal(modelLockNote(TURN_RUNNING_REASON), TURN_RUNNING_REASON);
  assert.equal(modelLockNote(PAUSED_REASON), PAUSED_REASON);
  assert.equal(modelLockNote(null), null);
});

test("modelResultCopy names each result", () => {
  assert.match(modelResultCopy("applied"), /next turn/);
  assert.match(modelResultCopy("sent"), /^Sent to Claude/);
  assert.equal(
    modelResultCopy("saved"),
    "Saved. Applies when the terminal session restarts.",
  );
  assert.match(modelResultCopy("unconfirmed"), /not confirmed/);
});

test("modelFailureCopy covers each error code and an unreachable server", () => {
  assert.equal(
    modelFailureCopy({ status: 409, error: "turn-running" }),
    TURN_RUNNING_REASON,
  );
  assert.match(
    modelFailureCopy({ status: 409, error: "session-state-refused" }),
    /current state/,
  );
  assert.match(
    modelFailureCopy({ status: 409, error: "no-live-session" }),
    /no live process/,
  );
  assert.match(
    modelFailureCopy({ status: 400, error: "invalid-model" }),
    /not available/,
  );
  assert.match(modelFailureCopy({ status: 0, error: null }), /reach Dispatch/);
  assert.match(
    modelFailureCopy({ status: 500, error: null }),
    /Couldn't change the model/,
  );
});

test("model messages use the session label", () => {
  assert.match(
    modelDisabledReason({
      composer: { enabled: true },
      turnRunning: true,
      busy: false,
      agentLabel: "Codex",
    }) ?? "",
    /^Codex is working/,
  );
  assert.match(modelResultCopy("sent", "Codex"), /to Codex/);
  assert.match(
    modelFailureCopy({ status: 409, error: "turn-running" }, "Codex"),
    /^Codex/,
  );
});
