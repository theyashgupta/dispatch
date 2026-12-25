import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PickerProvider } from "../../../shared/model-picker.js";
import {
  ComposerModelControl,
  ModelPickerPanel,
} from "./ComposerModelControl.js";

const providers: PickerProvider[] = [
  {
    id: "claude",
    label: "Claude",
    icon: "claude",
    models: [
      {
        id: "m-a",
        label: "Model A",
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
    ],
  },
  {
    id: "second",
    label: "Second provider",
    icon: "no-such-icon",
    models: [{ id: "m-b", label: "Model B", optionSets: [] }],
  },
];

const html = (providerId: string, modelId: string) =>
  renderToStaticMarkup(
    createElement(ModelPickerPanel, {
      providers,
      selection: { providerId, modelId },
      onPick: () => undefined,
    }),
  );

test("the picker renders one rail tab per provider, with the Claude mark or the neutral icon", () => {
  const out = html("claude", "m-a");
  assert.match(out, /role="tab"[^>]*aria-label="Claude"/);
  assert.match(out, /role="tab"[^>]*aria-label="Second provider"/);
  assert.match(out, /data-provider-icon="fallback"/);
  assert.match(out, /data-provider-icon="claude"[^>]*fill-\(--icon-claude\)/);
});

test("the picker lists the models of the current provider and its option sets", () => {
  const claude = html("claude", "m-a");
  assert.match(claude, /Model A/);
  assert.doesNotMatch(claude, /Model B/);
  assert.match(claude, /role="radiogroup" aria-label="Effort"/);
  assert.match(claude, /role="radio" aria-checked="true"[^>]*>.*High/);
  const second = html("second", "m-b");
  assert.match(second, /Model B/);
  assert.doesNotMatch(second, /Model A/);
  assert.doesNotMatch(second, /radiogroup/);
});

test("unavailable and locked providers explain disabled choices even without models", () => {
  for (const locked of [false, true]) {
    const disabledReason = locked
      ? "A started chat stays on its provider"
      : "Sign in to Codex.";
    const out = renderToStaticMarkup(
      createElement(ModelPickerPanel, {
        providers: [
          {
            ...providers[1],
            disabledReason,
            settings: !locked,
            models: locked ? providers[1].models : [],
          },
        ],
        selection: { providerId: "second", modelId: null },
        onPick: () => {},
      }),
    );
    assert.ok(out.includes(disabledReason));
    if (locked) assert.match(out, /aria-disabled="true"/);
    else assert.match(out, /href="#\/settings\/accounts"/);
  }
});

test("the picker explains loading, errors and empty results without offering a choice", () => {
  for (const listMessage of [
    undefined,
    "Loading models…",
    "Could not load models. Reopen to try again.",
  ]) {
    const out = renderToStaticMarkup(
      createElement(ModelPickerPanel, {
        providers: [],
        selection: { providerId: "claude", modelId: null },
        listMessage,
        onPick: () => {},
      }),
    );
    assert.ok(out.includes(listMessage ?? "No models available."));
    assert.doesNotMatch(out, /role="option"/);
  }
});

test("the started trigger keeps the provider mark and only the model and effort as visible text", () => {
  const out = renderToStaticMarkup(
    createElement(ComposerModelControl, {
      withStatus: true,
      model: {
        providers,
        selection: { providerId: "claude", modelId: "m-a" },
        pending: false,
        disabledReason: null,
        note: null,
        onOpen: () => {},
        onPick: () => {},
      },
    }),
  );
  assert.match(out, /data-provider-icon="claude"/);
  assert.match(out, /aria-label="Model: Claude Model A, effort High"/);
  assert.doesNotMatch(out, />Claude</);
});
