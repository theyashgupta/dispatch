import {
  CHAT_FOLDER_UNTRUSTED,
  type ChatPermissionMode,
  type ChatSummary,
  type CreateChatRequest,
} from "../../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../../shared/session-attachments.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../../shared/types.js";
import {
  isSessionEffort,
  type SessionModelOption,
  type SessionModelChoice,
  type SessionModelState,
} from "../../../../shared/session-model.js";

import {
  DEFAULT_PROVIDER,
  providerUnavailable,
  type ProviderModels,
} from "../../../../shared/model-picker.js";

export const MODEL_MEMORY_KEY = "dispatch.chat.models";
type Provider = NonNullable<ChatSummary["provider"]>;
interface Memory {
  provider: Provider;
  choices: Partial<Record<Provider, SessionModelChoice>>;
}

export function readMemory(value: unknown): Memory {
  const fallback: Memory = { provider: DEFAULT_PROVIDER.id, choices: {} };
  if (
    !value ||
    typeof value !== "object" ||
    !("provider" in value) ||
    !("choices" in value) ||
    !value.choices ||
    typeof value.choices !== "object" ||
    Array.isArray(value.choices)
  )
    return fallback;
  const { provider, choices } = value;
  if (provider !== DEFAULT_PROVIDER.id && provider !== "codex") return fallback;
  const parsed: Memory = { provider, choices: {} };
  for (const id of [DEFAULT_PROVIDER.id, "codex"] as const) {
    const choice = Reflect.get(choices, id) as unknown;
    if (choice === undefined) continue;
    if (
      !choice ||
      typeof choice !== "object" ||
      !("model" in choice) ||
      typeof choice.model !== "string" ||
      !choice.model
    )
      return fallback;
    const effort = "effort" in choice ? choice.effort : undefined;
    if (effort !== undefined && typeof effort !== "string") return fallback;
    parsed.choices[id] = {
      model: choice.model,
      ...(effort === undefined ? {} : { effort }),
    };
  }
  return parsed;
}

export function pruneMemory(catalog: ProviderModels[], memory: Memory): Memory {
  let next = memory;
  for (const id of [DEFAULT_PROVIDER.id, "codex"] as const) {
    const saved = next.choices[id];
    const provider = catalog.find((p) => p.id === id && p.state === "ready");
    if (
      !saved ||
      !provider ||
      provider.models.length === 0 ||
      provider.models.some((m) => m.value === saved.model)
    )
      continue;
    const choices = { ...next.choices };
    delete choices[id];
    next = { ...next, choices };
  }
  return next;
}

/**
 * Keep each provider's selection when switching.
 * @remarks Adapted from T3 Code composerDraftStore.ts.
 */
export function rememberModel(
  memory: Memory,
  provider: Provider,
  choice: SessionModelChoice,
): Memory {
  return { provider, choices: { ...memory.choices, [provider]: choice } };
}

export function resolveHomeModel(
  catalog: ProviderModels[] | undefined,
  memory: Memory,
  start?: SessionModelChoice,
) {
  const requested = start?.model;
  const match =
    requested === undefined
      ? undefined
      : catalog?.find(
          (p) =>
            p.state === "ready" && p.models.some((m) => m.value === requested),
        );
  const preferred =
    requested === undefined || catalog === undefined
      ? memory.provider
      : (match?.id ?? DEFAULT_PROVIDER.id);
  const codex =
    preferred === "codex" ? catalog?.find((p) => p.id === "codex") : undefined;
  const fallback =
    codex && codex.state !== "ready"
      ? `${providerUnavailable(codex.label, codex.state)} Using ${DEFAULT_PROVIDER.label} instead.`
      : null;
  const provider: Provider =
    preferred === "codex" && !fallback ? "codex" : DEFAULT_PROVIDER.id;
  const entry = catalog?.find((p) => p.id === provider && p.state === "ready");
  const saved = memory.choices[provider];
  const model = requested ?? saved?.model;
  const option = entry?.models.find((m) => m.value === model);
  const listed = (entry?.models.length ?? 0) > 0;
  const keepModel =
    option !== undefined ||
    !listed ||
    (provider === DEFAULT_PROVIDER.id && requested !== undefined);
  const linkedEffort = start?.effort;
  const validEffort =
    linkedEffort !== undefined &&
    (isSessionEffort(linkedEffort) || option?.efforts.includes(linkedEffort));
  const effort =
    (validEffort ? linkedEffort : undefined) ??
    (keepModel && model === saved?.model ? saved?.effort : undefined) ??
    (option?.defaultEffort && option.efforts.includes(option.defaultEffort)
      ? option.defaultEffort
      : undefined);
  const choice: SessionModelChoice = {
    ...(keepModel && model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
  const error =
    effort !== undefined &&
    listed &&
    (option ? !option.efforts.includes(effort) : provider === "codex")
      ? `The selected model does not support effort "${effort}". Choose a model and effort from the list.`
      : null;
  return { provider, choice, error, fallback };
}

export const SCRATCH_FOLDER_LABEL = "Scratch folder";

export const TRUST_FOLDER_TITLE = "Trust this folder?";

export function trustFolderBody(folder: string): string {
  return `${DEFAULT_PROVIDER.label} can read and run files in ${folder}. The project settings and hooks of this folder run in the chat.`;
}

export function untrustedFolder(result: {
  ok: boolean;
  error?: string | null;
  folder?: string;
}): string | null {
  return !result.ok &&
    result.error === CHAT_FOLDER_UNTRUSTED &&
    result.folder !== undefined
    ? result.folder
    : null;
}

export const RECENT_FOLDERS_MAX = 5;

export const PERMISSION_LABELS: Record<ChatPermissionMode, string> = {
  ask: "Ask before edits",
  skip: "Skip permission prompts",
};

export function folderLabel(folder: string | null): string {
  return folder === null ? SCRATCH_FOLDER_LABEL : shortFolderName(folder);
}

export function shortFolderName(folder: string): string {
  const parts = folder.split("/").filter(Boolean);
  return parts.at(-1) ?? folder;
}

export function chatFolderText(chat: Pick<ChatSummary, "folder" | "scratch">) {
  return chat.scratch ? SCRATCH_FOLDER_LABEL : chat.folder;
}

/**
 * The folders the home folder control offers: the workspaces, then the picked and recent chat folders.
 *
 * @remarks A scratch folder belongs to its own chat, so it is never offered again. A folder shows once, under the workspaces when it is one. A folder picked in the browser leads the recent list, so the control can mark it.
 */
export function folderChoices(
  workspaces: readonly string[],
  chats: readonly ChatSummary[],
  picked: string | null,
): { workspaces: string[]; recent: string[] } {
  const listed = [...new Set(workspaces)];
  const byNewest = [...chats]
    .filter((c) => !c.scratch)
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .map((c) => c.folder);
  const recent = [
    ...new Set(picked === null ? byNewest : [picked, ...byNewest]),
  ]
    .filter((f) => !listed.includes(f))
    .slice(0, RECENT_FOLDERS_MAX);
  return { workspaces: listed, recent };
}

export function homeModelState(
  choice: SessionModelChoice,
  options: SessionModelOption[] = [],
): SessionModelState {
  return {
    model: choice.model ?? null,
    effort: choice.effort ?? null,
    options,
    source: "settings",
    busy: false,
  };
}

/**
 * The account the home composer shows: the pick, else the active account, else none while the list loads.
 *
 * @remarks Only a pick goes in the create request, so a chat with no pick follows the active account.
 */
export function homeAccountId(
  accounts: readonly { id: string; inUse: boolean }[] | undefined,
  picked: string | null,
): string | undefined {
  if (picked !== null) return picked;
  if (accounts === undefined) return undefined;
  return accounts.find((a) => a.inUse)?.id ?? DEFAULT_CLAUDE_ACCOUNT_ID;
}

/**
 * Whether the chat home holds Send for a chat about a ticket while the card or its board folders load.
 *
 * @remarks A Send before the folders load starts a scratch chat, not a chat in the board folder.
 */
export function homeSendHeld(input: {
  fromCardId: string | undefined;
  folderPicked: boolean;
  cardLoading: boolean;
  foldersLoading: boolean;
}): boolean {
  return (
    input.fromCardId !== undefined &&
    !input.folderPicked &&
    (input.cardLoading || input.foldersLoading)
  );
}

/**
 * The body of the request that makes a chat.
 *
 * @remarks A scratch chat sends no folder, so the server makes the folder. An empty model choice is left out, so the server uses its default.
 */
export function createChatRequest(input: {
  provider?: Provider;
  explicitProvider?: boolean;
  text: string;
  attachments: SessionAttachmentUpload[];
  folder: string | null;
  trustFolder?: boolean;
  permissionMode: ChatPermissionMode;
  modelChoice: SessionModelChoice;
  accountId?: string | null;
  fromCardId?: string | null;
}): CreateChatRequest {
  const codex = input.provider === "codex";
  const explicit = codex || input.explicitProvider;
  const hasChoice =
    input.modelChoice.model !== undefined ||
    input.modelChoice.effort !== undefined;
  return {
    ...(explicit ? { provider: input.provider } : {}),
    text: input.text,
    ...(input.fromCardId == null ? {} : { fromCardId: input.fromCardId }),
    permissionMode: codex ? "ask" : input.permissionMode,
    ...(codex || input.accountId == null ? {} : { accountId: input.accountId }),
    ...(input.folder === null ? {} : { folder: input.folder }),
    ...(!codex && input.folder !== null && input.trustFolder === true
      ? { trustFolder: true }
      : {}),
    ...(hasChoice ? { modelChoice: input.modelChoice } : {}),
    ...(hasChoice && !explicit ? { modelRemembered: true } : {}),
    ...(input.attachments.length === 0
      ? {}
      : { attachments: input.attachments }),
  };
}
