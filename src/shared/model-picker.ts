import type { PendingSwitch } from "./chats.js";
import {
  CLAUDE_AGENT_LABEL,
  SESSION_EFFORTS,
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
  switchable?: boolean;
  pendingSwitch?: PendingSwitch;
  memory?: Partial<Record<PendingSwitch["provider"], SessionModelChoice>>;
  switching?: boolean;
  listMessage?: string;
  onSwitch?: (pick: PendingSwitch) => void;
  id: string;
  catalog?: ProviderModels[];
  onOpen: () => void;
  onApplied?: (choice: SessionModelChoice) => void;
}
export function providerLabel(id: string = DEFAULT_PROVIDER.id) {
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
  pendingSwitch?: boolean;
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
export function providerSendRefusal(label: string, state: string | null) {
  return `${providerUnavailable(label, state)} Try again or choose another provider.`;
}

export function providerUnavailable(label: string, state: string | null) {
  switch (state) {
    case "not-installed":
      return `${label} is not installed.`;
    case "not-logged-in":
      return `${label} is not signed in.`;
    case "too-old":
      return `${label} version is too old.`;
    default:
      return `${label} could not be checked.`;
  }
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

/**
 * Defer changes across providers until a message is sent.
 * @remarks Adapted from T3 Code useApplyThreadModelPick so an open session keeps its native model until the handoff.
 */
export function sessionPicker(
  state: SessionModelState,
  picker?: SessionPicker,
  blocked?: string,
  streamProvider?: string,
) {
  const id = picker?.id ?? streamProvider;
  if (!id)
    return {
      switchPick: undefined,
      agentLabel: undefined,
      onApplied: undefined,
      providers: pickerProviders(state),
      selection: pickerSelection(state),
      choice: (pick: PickerPick) => pickToChoice(pick, state),
    };
  const models = [...state.options];
  if (
    id === DEFAULT_PROVIDER.id &&
    state.model !== null &&
    !models.some((m) => m.value === state.model)
  ) {
    models.push({
      value: state.model,
      label: state.model,
      efforts: [...SESSION_EFFORTS],
    });
  }
  const provider: ProviderModels = {
    id,
    label: providerLabel(id),
    state: "ready",
    models,
  };
  const catalog = (picker?.catalog ?? []).map((p) =>
    p.id === id ? provider : p,
  );
  if (!catalog.includes(provider)) catalog.push(provider);
  if (picker?.switchable && picker.listMessage) {
    const other = id === "codex" ? DEFAULT_PROVIDER.id : "codex";
    if (!catalog.some((p) => p.id === other))
      catalog.push({
        id: other,
        label: providerLabel(other),
        state: "error",
        models: [],
      });
  }
  const pending = picker?.switchable ? picker.pendingSwitch : undefined;
  const selection = {
    providerId: pending?.provider ?? id,
    modelId: pending ? (pending.modelChoice?.model ?? null) : state.model,
  };
  const target = catalog.find((p) => p.id === selection.providerId);
  const providers = catalogProviders(
    catalog,
    selection,
    pending ? (pending.modelChoice?.effort ?? null) : state.effort,
    picker?.switchable ? undefined : id,
  );
  if (picker?.switchable) {
    for (const row of providers) {
      if (row.id === id) continue;
      if (picker.listMessage) {
        row.disabledReason = picker.listMessage;
        row.settings = false;
      } else row.disabledReason ??= blocked;
    }
  }
  function switchPick(pick: PickerPick): PendingSwitch | null {
    const provider = pick.providerId;
    if (!picker?.switchable || (provider !== "claude" && provider !== "codex"))
      return null;
    if (provider === id) {
      if (!pending) return null;
      if (pick.kind === "model" && pick.modelId === state.model)
        return { provider };
      const modelChoice = selectedChoice(pick);
      return modelChoice ? { provider, modelChoice } : null;
    }
    if (blocked || picker.listMessage) return null;
    const source =
      pending?.provider === provider
        ? pending.modelChoice
        : picker.memory?.[provider];
    const modelChoice = catalogChoice(
      pick,
      catalog.find((p) => p.id === provider),
      source ?? {},
    );
    return modelChoice
      ? {
          provider,
          modelChoice,
          ...(pending?.trustFolder ? { trustFolder: true } : {}),
        }
      : null;
  }
  const selectedChoice = (pick: PickerPick) =>
    catalogChoice(pick, provider, {
      model: state.model ?? undefined,
      effort: state.effort ?? undefined,
    });
  return {
    agentLabel: target?.label ?? providerLabel(selection.providerId),
    selection,
    switchPick,
    providers,
    onApplied(pick: PickerPick) {
      const selected = selectedChoice(pick);
      if (selected) picker?.onApplied?.(selected);
    },
    choice(pick: PickerPick): SessionModelChoice | null {
      if (pending) return null;
      if (
        pick.kind === "model"
          ? pick.modelId === state.model
          : pick.value === state.effort
      )
        return null;
      const next = selectedChoice(pick);
      if (!next) return null;
      if (
        id === DEFAULT_PROVIDER.id &&
        pick.kind === "model" &&
        next.effort === state.effort
      )
        return { model: pick.modelId };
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
