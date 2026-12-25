import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionModelState } from "./session-model.js";
import {
  isPickerShortcut,
  pickerProviders,
  pickerSelection,
  pickerSummary,
  pickToChoice,
} from "./model-picker.js";

const state: SessionModelState = {
  model: "claude-opus-5-5",
  effort: "high",
  options: [
    { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"] },
    { value: "claude-haiku-5-5", label: "Haiku 5.5", efforts: [] },
  ],
  source: "cli",
  busy: false,
};

test("the picker uses the session label and its provider icon", () => {
  const [provider] = pickerProviders(state, "Codex");
  assert.equal(provider.label, "Codex");
  assert.equal(provider.icon, "codex");
  const { providerId } = pickerSelection(state, "Codex");
  assert.equal(providerId, provider.id);
  assert.deepEqual(
    pickToChoice(
      { kind: "model", providerId, modelId: "gpt-5.5" },
      state,
      "Codex",
    ),
    { model: "gpt-5.5" },
  );
});

test("pickerProviders lists one Claude provider with each model and its effort set", () => {
  const [claude, ...rest] = pickerProviders(state);
  assert.equal(rest.length, 0);
  assert.deepEqual([claude.id, claude.label], ["claude", "Claude"]);
  assert.deepEqual(
    claude.models.map((m) => [m.id, m.optionSets.map((s) => s.value)]),
    [
      ["claude-opus-5-5", ["high"]],
      ["claude-haiku-5-5", []],
    ],
  );
  assert.deepEqual(
    claude.models[0].optionSets[0].choices.map((c) => c.label),
    ["Low", "High"],
  );
});

test("pickerProviders keeps a current model the list does not name", () => {
  const [claude] = pickerProviders({ ...state, model: "claude-test-x" });
  assert.equal(claude.models.at(-1)?.label, "claude-test-x");
});

test("pickerSummary names the model and its effort, or the default model", () => {
  const providers = pickerProviders(state);
  assert.deepEqual(
    pickerSummary(providers, pickerSelection(state)).model,
    "Opus 5.5",
  );
  assert.equal(pickerSummary(providers, pickerSelection(state)).option, "High");
  const none = pickerSummary(pickerProviders({ ...state, model: null }), {
    providerId: "claude",
    modelId: null,
  });
  assert.deepEqual([none.model, none.option], ["Default model", null]);
});

test("pickToChoice sends only a real change on the Claude provider", () => {
  const model = (modelId: string, providerId = "claude") =>
    ({ kind: "model", providerId, modelId }) as const;
  const effort = (value: string) =>
    ({ kind: "option", providerId: "claude", setId: "effort", value }) as const;
  assert.deepEqual(pickToChoice(model("claude-haiku-5-5"), state), {
    model: "claude-haiku-5-5",
  });
  assert.equal(pickToChoice(model("claude-opus-5-5"), state), null);
  assert.equal(pickToChoice(model("gpt-x", "other"), state), null);
  assert.deepEqual(pickToChoice(effort("low"), state), { effort: "low" });
  assert.equal(pickToChoice(effort("high"), state), null);
  assert.equal(pickToChoice(effort("max"), state), null);
});

test("isPickerShortcut takes Cmd or Ctrl with Shift and M, and nothing else", () => {
  const key = (over: Partial<KeyboardEvent>) => ({
    metaKey: false,
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    key: "M",
    ...over,
  });
  assert.equal(isPickerShortcut(key({ metaKey: true })), true);
  assert.equal(isPickerShortcut(key({ ctrlKey: true, key: "m" })), true);
  assert.equal(
    isPickerShortcut(key({ metaKey: true, shiftKey: false })),
    false,
  );
  assert.equal(isPickerShortcut(key({ metaKey: true, altKey: true })), false);
  assert.equal(isPickerShortcut(key({ metaKey: true, key: "k" })), false);
  assert.equal(isPickerShortcut(key({})), false);
});
