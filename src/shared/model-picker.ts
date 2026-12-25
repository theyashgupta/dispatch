import {
  CLAUDE_AGENT_LABEL,
  type SessionModelOption,
  type SessionModelChoice,
  type SessionModelState,
} from "./session-model.js";
import {
  DEFAULT_MODEL_LABEL,
  effortChoices,
  modelEfforts,
} from "./composer-model.js";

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

export interface ProviderModels {
  id: string;
  label: string;
  state: "ready" | "not-installed" | "not-logged-in" | "too-old" | "error";
  models: SessionModelOption[];
}
export interface SessionPicker {
  id: string;
  catalog?: ProviderModels[];
  onOpen: () => void;
  onApplied?: (choice: SessionModelChoice) => void;
}
export function providerLabel(id: string) {
  return id === DEFAULT_PROVIDER.id
    ? DEFAULT_PROVIDER.label
    : id.charAt(0).toUpperCase() + id.slice(1);
}
export interface PickerProvider {
  disabledReason?: string;
  settings?: boolean;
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
  listMessage?: string;
  agentLabel?: string;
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

export const DEFAULT_PROVIDER = {
  id: "claude",
  label: CLAUDE_AGENT_LABEL,
  icon: "claude",
} as const;
const EFFORT_SET = "effort";

export function pickerProviders(state: SessionModelState): PickerProvider[] {
  const listed = state.options.map((o) => ({ id: o.value, label: o.label }));
  if (state.model !== null && !listed.some((m) => m.id === state.model)) {
    listed.push({ id: state.model, label: state.model });
  }
  const models = listed.map((m) =>
    pickerModel(
      m.id,
      m.label,
      modelEfforts({ model: m.id, options: state.options }),
      m.id === state.model ? state.effort : null,
    ),
  );
  return [{ ...DEFAULT_PROVIDER, models }];
}
function pickerModel(
  id: string,
  label: string,
  choices: PickerChoice[],
  value: string | null,
): PickerModel {
  return {
    id,
    label,
    optionSets: choices.length
      ? [{ id: EFFORT_SET, label: "Effort", value, choices }]
      : [],
  };
}
const unavailable = {
  "not-installed": "is not installed.",
  "not-logged-in": "is not signed in.",
  "too-old": "needs an update.",
  error: "could not be checked.",
};

export function providerUnavailable(
  label: string,
  state: Exclude<ProviderModels["state"], "ready">,
) {
  return `${label} ${unavailable[state]}`;
}

/**
 * Keep started chats on their original provider even if its catalog disappears.
 * @remarks Adapted from T3 Code ChatView.logic.ts.
 */
export function catalogProviders(
  catalog: readonly ProviderModels[],
  selection: PickerSelection,
  effort: string | null,
  locked?: string,
): PickerProvider[] {
  return catalog.map(({ id, label, state, models }) => {
    const other = locked !== undefined && locked !== id;
    const disabledReason = other
      ? "A started chat stays on its provider"
      : state === "ready"
        ? undefined
        : providerUnavailable(label, state);
    return {
      id,
      label,
      icon: id,
      disabledReason,
      settings: !other && state !== "ready",
      models: models.map((m) =>
        pickerModel(
          m.value,
          m.label,
          effortChoices(m.efforts),
          id === selection.providerId && m.value === selection.modelId
            ? effort
            : null,
        ),
      ),
    };
  });
}

export function catalogChoice(
  pick: PickerPick,
  provider: ProviderModels | undefined,
  current: SessionModelChoice,
): SessionModelChoice | null {
  if (
    !provider ||
    provider.state !== "ready" ||
    provider.id !== pick.providerId
  )
    return null;
  const option = provider.models.find(
    (m) => m.value === (pick.kind === "model" ? pick.modelId : current.model),
  );
  if (!option) return null;
  if (pick.kind === "option") {
    if (pick.setId !== EFFORT_SET || !option.efforts.includes(pick.value))
      return null;
    return { model: option.value, effort: pick.value };
  }
  const effort =
    current.effort !== undefined && option.efforts.includes(current.effort)
      ? current.effort
      : option.defaultEffort;
  if (effort !== undefined && !option.efforts.includes(effort))
    return { model: option.value };
  return { model: option.value, ...(effort === undefined ? {} : { effort }) };
}

export function sessionPicker(
  state: SessionModelState,
  picker?: SessionPicker,
) {
  if (!picker)
    return {
      agentLabel: undefined,
      providers: pickerProviders(state),
      selection: pickerSelection(state),
      choice: (pick: PickerPick) => pickToChoice(pick, state),
    };
  const { id } = picker;
  const provider: ProviderModels = {
    id,
    label: providerLabel(id),
    state: "ready",
    models: state.options,
  };
  const catalog = (picker.catalog ?? []).map((p) =>
    p.id === id ? provider : p,
  );
  if (!catalog.includes(provider)) catalog.push(provider);
  const selection = { providerId: id, modelId: state.model };
  return {
    agentLabel: provider.label,
    selection,
    providers: catalogProviders(catalog, selection, state.effort, id),
    choice(pick: PickerPick): SessionModelChoice | null {
      if (
        pick.kind === "model"
          ? pick.modelId === state.model
          : pick.value === state.effort
      )
        return null;
      const next = catalogChoice(pick, provider, {
        model: state.model ?? undefined,
        effort: state.effort ?? undefined,
      });
      if (!next) return null;
      return pick.kind === "option" ? { effort: pick.value } : next;
    },
  };
}

export function pickerSelection(state: SessionModelState): PickerSelection {
  return { providerId: DEFAULT_PROVIDER.id, modelId: state.model };
}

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

export function pickToChoice(
  pick: PickerPick,
  state: SessionModelState,
): SessionModelChoice | null {
  if (pick.providerId !== DEFAULT_PROVIDER.id) return null;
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
 * @remarks The picker shortcut does not reach a focused terminal, which runs in its own frame.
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
