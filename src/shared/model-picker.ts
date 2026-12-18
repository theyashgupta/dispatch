import {
  CLAUDE_AGENT_LABEL,
  type SessionModelChoice,
  type SessionModelState,
} from "./session-model.js";
import { DEFAULT_MODEL_LABEL, modelEfforts } from "./composer-model.js";

export interface PickerChoice {
  value: string;
  label: string;
}

export interface PickerOptionSet {
  id: string;
  label: string;
  value: string | null;
  choices: PickerChoice[];
}

export interface PickerModel {
  id: string;
  label: string;
  optionSets: PickerOptionSet[];
}

export interface PickerProvider {
  id: string;
  label: string;
  icon: string;
  models: PickerModel[];
}

export interface PickerSelection {
  providerId: string;
  modelId: string | null;
}

export interface ComposerModel {
  providers: PickerProvider[];
  selection: PickerSelection;
  disabledReason: string | null;
  pending: boolean;
  note: { text: string; error: boolean } | null;
  onPick: (pick: PickerPick) => void;
  onOpen: () => void;
}

export type PickerPick =
  | { kind: "model"; providerId: string; modelId: string }
  | { kind: "option"; providerId: string; setId: string; value: string };

const CLAUDE = {
  id: "claude",
  label: CLAUDE_AGENT_LABEL,
  icon: "claude",
} as const;
const EFFORT_SET = "effort";

/**
 * The providers the session can run, built from the session model state.
 *
 * @remarks Dispatch runs only Claude Code today, so the list has one provider. A model missing from the
 * options is added under its raw id, so the current model always shows.
 */
export function pickerProviders(state: SessionModelState): PickerProvider[] {
  const listed = state.options.map((o) => ({ id: o.value, label: o.label }));
  if (state.model !== null && !listed.some((m) => m.id === state.model)) {
    listed.push({ id: state.model, label: state.model });
  }
  const models = listed.map((m) => {
    const choices = modelEfforts({ model: m.id, options: state.options }).map(
      (e) => ({ value: e.value, label: e.label }),
    );
    return {
      ...m,
      optionSets:
        choices.length === 0
          ? []
          : [
              {
                id: EFFORT_SET,
                label: "Effort",
                value: m.id === state.model ? state.effort : null,
                choices,
              },
            ],
    };
  });
  return [{ ...CLAUDE, models }];
}

/** The provider and model the session runs now. */
export function pickerSelection(state: SessionModelState): PickerSelection {
  return { providerId: CLAUDE.id, modelId: state.model };
}

/** The trigger text: the model label and the value of its first option set. */
export function pickerSummary(
  providers: readonly PickerProvider[],
  selection: PickerSelection,
): { provider: PickerProvider | null; model: string; option: string | null } {
  const provider = providers.find((p) => p.id === selection.providerId) ?? null;
  const model =
    provider?.models.find((m) => m.id === selection.modelId) ?? null;
  const set = model?.optionSets[0];
  const option =
    set?.choices.find((c) => c.value === set.value)?.label ??
    (set?.value == null ? null : set.value);
  return {
    provider,
    model: model?.label ?? selection.modelId ?? DEFAULT_MODEL_LABEL,
    option,
  };
}

/**
 * The session model change a pick asks for, or null when it changes nothing.
 *
 * @remarks Only the Claude provider and its effort set map to a change today; another provider needs its
 * own runtime before it can be picked.
 */
export function pickToChoice(
  pick: PickerPick,
  state: SessionModelState,
): SessionModelChoice | null {
  if (pick.providerId !== CLAUDE.id) return null;
  if (pick.kind === "model") {
    return pick.modelId === state.model ? null : { model: pick.modelId };
  }
  if (pick.setId !== EFFORT_SET || pick.value === state.effort) return null;
  const effort = modelEfforts(state).find((e) => e.value === pick.value);
  return effort === undefined ? null : { effort: effort.value };
}

/**
 * True for the picker shortcut, Cmd+Shift+M (Ctrl+Shift+M off macOS).
 *
 * @remarks T3 Code binds the same chord; it does not reach a focused terminal, which runs in its own frame.
 */
export function isPickerShortcut(
  e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key">,
): boolean {
  return (
    (e.metaKey || e.ctrlKey) &&
    e.shiftKey &&
    !e.altKey &&
    e.key.toLowerCase() === "m"
  );
}
