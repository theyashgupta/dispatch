import type { CommandItem } from "./chat-commands.js";
import type { ComposerModel, PickerPick } from "./model-picker.js";

export const MODEL_COMMANDS: readonly CommandItem[] = [
  {
    name: "model",
    description: "Switch the model",
    source: "dispatch",
    run: "client",
  },
  {
    name: "effort",
    description: "Set the effort for the selected model",
    source: "dispatch",
    run: "client",
  },
];

export type ClientCommandAction =
  | { kind: "pick"; pick: PickerPick }
  | { kind: "hint" | "error"; text: string };

const MODEL_HINT = "Name a model, for example /model opus";
const EFFORT_HINT = "Name a level, for example /effort high";

/**
 * What a `/model` or `/effort` draft does.
 *
 * @remarks The picks go through the same mutation as the model menu, so the command and the menu cannot disagree on what is allowed. Nothing is sent to the session as text.
 */
export function clientCommandAction(
  name: string,
  args: string,
  model: ComposerModel | null,
): ClientCommandAction {
  const effort = name === "effort";
  if (args === "" && model?.selection.providerId === "codex")
    return {
      kind: "hint",
      text: effort
        ? "Name an effort level from the model list."
        : "Name a model from the list.",
    };
  if (args === "")
    return { kind: "hint", text: effort ? EFFORT_HINT : MODEL_HINT };
  if (model === null) {
    return { kind: "error", text: "The model list is not loaded yet." };
  }
  if (model.disabledReason !== null) {
    return { kind: "error", text: model.disabledReason };
  }
  const want = args.toLowerCase();
  const provider = model.providers.find(
    (p) => p.id === model.selection.providerId,
  );
  if (provider?.disabledReason)
    return { kind: "error", text: provider.disabledReason };
  if (!effort) {
    const models = provider?.models ?? [];
    const found = models.find(
      (m) => m.id.toLowerCase() === want || m.label.toLowerCase() === want,
    );
    if (found === undefined || provider === undefined) {
      return {
        kind: "error",
        text: `No model named ${args}. Models: ${models.map((m) => m.label).join(", ")}`,
      };
    }
    return {
      kind: "pick",
      pick: { kind: "model", providerId: provider.id, modelId: found.id },
    };
  }
  const set = provider?.models.find((m) => m.id === model.selection.modelId)
    ?.optionSets[0];
  if (provider === undefined || set === undefined) {
    return { kind: "error", text: "This model has no effort setting." };
  }
  const choice = set.choices.find(
    (c) => c.value.toLowerCase() === want || c.label.toLowerCase() === want,
  );
  if (choice === undefined) {
    return {
      kind: "error",
      text: `No effort level named ${args}. Levels: ${set.choices.map((c) => c.value).join(", ")}`,
    };
  }
  return {
    kind: "pick",
    pick: {
      kind: "option",
      providerId: provider.id,
      setId: set.id,
      value: choice.value,
    },
  };
}
