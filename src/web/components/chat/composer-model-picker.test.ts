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

test("The narrow model button keeps the effort in its accessible name", () => {
  const out = renderToStaticMarkup(
    createElement(ComposerModelControl, {
      model: {
        providers,
        selection: { providerId: "claude", modelId: "m-a" },
        disabledReason: null,
        pending: false,
        note: null,
        onPick: () => undefined,
        onOpen: () => undefined,
      },
    }),
  );
  assert.match(out, /aria-label="Model: Claude Model A, effort High"/);
  assert.match(
    out,
    /<span class="[^"]*@max-sm\/with-account:hidden[^"]*">High<\/span>/,
  );
});
