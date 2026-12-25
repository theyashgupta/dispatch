import assert from "node:assert/strict";
import { test } from "node:test";
import { clientCommandAction } from "./chat-command-actions.js";
import type { ComposerModel } from "./model-picker.js";

const model = (over: Partial<ComposerModel> = {}): ComposerModel => ({
  providers: [
    {
      id: "claude",
      label: "Claude",
      icon: "claude",
      models: [
        {
          id: "opus",
          label: "Opus",
          optionSets: [
            {
              id: "effort",
              label: "Effort",
              value: "high",
              choices: [
                { value: "low", label: "Low" },
                { value: "high", label: "High" },
              ],
            },
          ],
        },
        { id: "haiku", label: "Haiku", optionSets: [] },
      ],
    },
  ],
  selection: { providerId: "claude", modelId: "opus" },
  disabledReason: null,
  pending: false,
  note: null,
  onPick: () => undefined,
  onOpen: () => undefined,
  ...over,
});

test("/model with a name picks that model, by id or label", () => {
  const pick = {
    kind: "pick",
    pick: { kind: "model", providerId: "claude", modelId: "haiku" },
  };
  assert.deepEqual(clientCommandAction("model", "haiku", model()), pick);
  assert.deepEqual(clientCommandAction("model", "HAIKU", model()), pick);
});

test("/effort with a level picks it on the current model", () => {
  assert.deepEqual(clientCommandAction("effort", "low", model()), {
    kind: "pick",
    pick: {
      kind: "option",
      providerId: "claude",
      setId: "effort",
      value: "low",
    },
  });
});

test("no argument gives a hint and a wrong argument gives an error", () => {
  assert.equal(clientCommandAction("model", "", model()).kind, "hint");
  assert.equal(clientCommandAction("effort", "", model()).kind, "hint");
  const bad = clientCommandAction("model", "banana", model());
  assert.equal(bad.kind, "error");
  assert.match("text" in bad ? bad.text : "", /Opus, Haiku/);
  const level = clientCommandAction("effort", "banana", model());
  assert.equal(level.kind, "error");
  assert.match("text" in level ? level.text : "", /low, high/);
});

test("a locked or missing model control refuses with its reason", () => {
  assert.deepEqual(
    clientCommandAction("model", "haiku", model({ disabledReason: "Busy" })),
    { kind: "error", text: "Busy" },
  );
  assert.equal(clientCommandAction("model", "haiku", null).kind, "error");
});

test("a model without effort levels refuses /effort", () => {
  const out = clientCommandAction(
    "effort",
    "low",
    model({ selection: { providerId: "claude", modelId: "haiku" } }),
  );
  assert.equal(out.kind, "error");
});

test("commands refuse disabled providers", () => {
  const control = model();
  control.providers[0].disabledReason = "Unavailable";
  assert.deepEqual(clientCommandAction("model", "haiku", control), {
    kind: "error",
    text: "Unavailable",
  });
});

test("bare Claude commands keep their example hints in chat", () => {
  const control = model({ agentLabel: "Claude" });
  assert.deepEqual(clientCommandAction("model", "", control), {
    kind: "hint",
    text: "Name a model, for example /model opus",
  });
  assert.deepEqual(clientCommandAction("effort", "", control), {
    kind: "hint",
    text: "Name a level, for example /effort high",
  });
  const codex = model({
    agentLabel: "Codex",
    selection: { providerId: "codex", modelId: null },
  });
  assert.deepEqual(clientCommandAction("model", "", codex), {
    kind: "hint",
    text: "Name a model from the list.",
  });
});
