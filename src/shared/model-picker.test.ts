import { clientCommandAction } from "./chat-command-actions.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionModelState } from "./session-model.js";
import {
  catalogProviders,
  catalogChoice,
  sessionPicker,
  type ProviderModels,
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
  const picker = sessionPicker(
    {
      ...state,
      model: null,
      effort: null,
      options: [{ value: "gpt-5.5", label: "GPT-5.5", efforts: ["high"] }],
    },
    { id: "codex", onOpen() {} },
  );
  const [provider] = picker.providers;
  assert.equal(provider.label, "Codex");
  assert.equal(provider.icon, "codex");
  const { providerId } = picker.selection;
  assert.equal(providerId, provider.id);
  assert.deepEqual(
    picker.choice({ kind: "model", providerId, modelId: "gpt-5.5" }),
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

test("catalog locks the other provider and accepts only advertised efforts", () => {
  const catalog: ProviderModels[] = [
    { id: "claude", label: "Claude", state: "ready", models: state.options },
    {
      id: "codex",
      label: "Codex",
      state: "ready",
      models: [{ value: "m", label: "Model", efforts: ["fast"] }],
    },
  ];
  const providers = catalogProviders(
    catalog,
    { providerId: "codex", modelId: "m" },
    "fast",
    "codex",
  );
  assert.equal(
    providers[0].disabledReason,
    "A started chat stays on its provider",
  );
  assert.equal(providers[1].models[0].optionSets[0].choices[0].value, "fast");
  for (const status of [
    "not-installed",
    "not-logged-in",
    "too-old",
    "error",
  ] as const) {
    const [row] = catalogProviders(
      [{ ...catalog[1], state: status, models: [] }],
      pickerSelection(state),
      null,
    );
    assert.ok(row.disabledReason);
    assert.equal(row.settings, true);
  }
});

test("started choices reject unlisted models and locked providers, and send open effort strings", () => {
  const provider: ProviderModels = {
    id: "codex",
    label: "Codex",
    state: "ready",
    models: [
      { value: "b", label: "B", efforts: ["fast"], defaultEffort: "fast" },
    ],
  };
  const picker = { id: provider.id, catalog: [provider], onOpen: () => {} };
  const session = { ...state, options: provider.models };
  const control = sessionPicker(session, picker);
  assert.equal(
    control.choice({ kind: "model", providerId: "claude", modelId: "b" }),
    null,
  );
  assert.equal(
    control.choice({ kind: "model", providerId: "codex", modelId: "missing" }),
    null,
  );
  assert.deepEqual(
    control.choice({ kind: "model", providerId: "codex", modelId: "b" }),
    { model: "b", effort: "fast" },
  );
  const current = sessionPicker({ ...session, model: "b" }, picker);
  assert.deepEqual(
    current.choice({
      kind: "option",
      providerId: "codex",
      setId: "effort",
      value: "fast",
    }),
    { effort: "fast" },
  );
  assert.equal(
    current.choice({
      kind: "option",
      providerId: "codex",
      setId: "effort",
      value: "max",
    }),
    null,
  );
});

test("the session owns its models when the catalog differs or omits its provider", () => {
  const own: ProviderModels = {
    id: "claude",
    label: "Claude",
    state: "error",
    models: [],
  };
  const other: ProviderModels = {
    ...own,
    id: "codex",
    label: "Codex",
    state: "ready",
  };
  for (const catalog of [[own, other], [other], undefined]) {
    const control = sessionPicker(state, {
      id: "claude",
      catalog,
      onOpen: () => {},
    });
    const row = control.providers.find((p) => p.id === "claude");
    assert.equal(row?.icon, "claude");
    assert.deepEqual(
      row?.models.map((m) => m.id),
      state.options.map((m) => m.value),
    );
    assert.deepEqual(
      control.choice({
        kind: "model",
        providerId: "claude",
        modelId: state.options[1].value,
      }),
      { model: state.options[1].value },
    );
  }
});
test("switching models keeps a supported effort before the default", () => {
  const provider: ProviderModels = {
    id: "codex",
    label: "Codex",
    state: "ready",
    models: [
      {
        value: "b",
        label: "B",
        efforts: ["fast", "slow"],
        defaultEffort: "fast",
      },
      { value: "c", label: "C", efforts: [] },
    ],
  };
  const pick = { kind: "model", modelId: "b", providerId: "codex" } as const;
  const current = { model: "a", effort: "slow" };
  assert.deepEqual(catalogChoice(pick, provider, current), {
    model: "b",
    effort: "slow",
  });
  assert.deepEqual(
    catalogChoice(pick, provider, { ...current, effort: "invalid" }),
    { model: "b", effort: "fast" },
  );
  assert.deepEqual(
    catalogChoice({ ...pick, modelId: "c" }, provider, current),
    { model: "c" },
  );
  const control = sessionPicker(
    { ...state, ...current, options: provider.models },
    { id: "codex", onOpen: () => {} },
  );
  assert.deepEqual(control.choice(pick), { model: "b", effort: "slow" });
});

test("a Claude model change omits an unchanged effort and sends a different default", () => {
  const options = [
    {
      value: "next",
      label: "Next",
      efforts: ["high", "low"],
      defaultEffort: "low",
    },
  ];
  const pick = {
    kind: "model",
    modelId: "next",
    providerId: "claude",
  } as const;
  const picker = { id: "claude", onOpen: () => {} };
  assert.deepEqual(sessionPicker({ ...state, options }, picker).choice(pick), {
    model: "next",
  });
  assert.deepEqual(
    sessionPicker({ ...state, options, effort: "max" }, picker).choice(pick),
    { model: "next", effort: "low" },
  );
});

test("a started Claude chat keeps its unlisted current model and all efforts", () => {
  const control = sessionPicker(
    { ...state, model: "custom" },
    { id: "claude", onOpen: () => {} },
  );
  const current = control.providers[0].models.find((m) => m.id === "custom");
  assert.deepEqual(
    current?.optionSets[0].choices.map((c) => c.value),
    ["low", "medium", "high", "xhigh", "max"],
  );
  const action = clientCommandAction("effort", "max", {
    ...control,
    pending: false,
    disabledReason: null,
    note: null,
    onOpen: () => {},
    onPick: () => {},
  });
  assert.equal(action.kind, "pick");
  if (action.kind === "pick")
    assert.deepEqual(control.choice(action.pick), { effort: "max" });
  assert.equal(
    control.choice({ kind: "model", providerId: "claude", modelId: "other" }),
    null,
  );
});

test("plain sessions defer provider and effort picks and can cancel after a reload", () => {
  const codex: ProviderModels = {
    id: "codex",
    label: "Codex",
    state: "ready",
    models: [{ value: "b", label: "B", efforts: ["fast", "slow"] }],
  };
  const picker = {
    id: "claude",
    switchable: true,
    catalog: [codex],
    memory: { codex: { effort: "fast" } },
    onOpen: () => {},
  };
  const pick = { kind: "model", providerId: "codex", modelId: "b" } as const;
  const current = sessionPicker(state, picker);
  assert.equal(current.providers[0].disabledReason, undefined);
  const pendingSwitch = current.switchPick?.(pick);
  assert.deepEqual(pendingSwitch, {
    provider: "codex",
    modelChoice: { model: "b", effort: "fast" },
  });
  assert.ok(pendingSwitch);
  const pending = sessionPicker(state, { ...picker, pendingSwitch });
  assert.deepEqual(pending.selection, { providerId: "codex", modelId: "b" });
  assert.equal(pending.agentLabel, "Codex");
  assert.deepEqual(
    pending.switchPick?.({
      kind: "option",
      providerId: "codex",
      setId: "effort",
      value: "slow",
    }),
    { provider: "codex", modelChoice: { model: "b", effort: "slow" } },
  );
  assert.deepEqual(
    pending.switchPick?.({
      kind: "model",
      providerId: "claude",
      modelId: state.options[0].value,
    }),
    { provider: "claude" },
  );
  assert.equal(
    sessionPicker(state, {
      ...picker,
      catalog: [{ ...codex, state: "error" }],
    }).switchPick?.(pick),
    null,
  );
});

test("the current provider keeps model and effort choices during queue and catalog problems", () => {
  for (const listMessage of [
    "Loading models…",
    "Could not load models. Reopen to try again.",
    undefined,
  ]) {
    const picker = {
      id: "claude",
      switchable: true,
      onOpen: () => {},
      listMessage,
    };
    const menu = sessionPicker(state, picker, "Queued messages");
    assert.equal(
      menu.providers.find((p) => p.id === "claude")?.disabledReason,
      undefined,
    );
    assert.deepEqual(
      menu.choice({
        kind: "option",
        providerId: "claude",
        setId: "effort",
        value: "low",
      }),
      { effort: "low" },
    );
    const change = {
      kind: "model",
      providerId: "claude",
      modelId: state.options[1].value,
    } as const;
    assert.deepEqual(menu.choice(change), { model: change.modelId });
    if (listMessage)
      assert.equal(
        menu.providers.find((p) => p.id === "codex")?.disabledReason,
        listMessage,
      );
    const pending = sessionPicker(state, {
      ...picker,
      pendingSwitch: { provider: "codex" },
    });
    assert.deepEqual(pending.switchPick?.(change), {
      provider: "claude",
      modelChoice: { model: change.modelId },
    });
  }
});
