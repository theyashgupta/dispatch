import { useEffect, useMemo, useRef, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import type { ChatPermissionMode } from "../../../../shared/chats.js";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import {
  catalogChoice,
  catalogProviders,
  DEFAULT_PROVIDER,
  providerLabel,
  type ComposerModel,
  type ProviderModels,
} from "../../../../shared/model-picker.js";
import {
  MODEL_COMMANDS,
  clientCommandAction,
} from "../../../../shared/chat-command-actions.js";
import {
  BUILTIN_COMMANDS,
  resolveCommand,
} from "../../../../shared/chat-commands.js";
import { pageLocation } from "../../../../shared/route.js";
import {
  composerAccountView,
  type ComposerAccount,
} from "../../../../shared/composer-account.js";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { hasDraftFilesOrPendingSend } from "@/components/chat/composer-draft";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FolderBrowserDialog } from "@/components/FolderBrowserDialog";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { ChatFolderControl } from "@/modules/chats/components/ChatFolderControl";
import { ChatHome } from "@/modules/chats/components/ChatHome";
import { ChatPermissionControl } from "@/modules/chats/components/ChatPermissionControl";
import {
  createChatRequest,
  folderChoices,
  homeAccountId,
  MODEL_MEMORY_KEY,
  readMemory,
  pruneMemory,
  rememberModel,
  resolveHomeModel,
  homeModelState,
  homeSendHeld,
  TRUST_FOLDER_TITLE,
  trustFolderBody,
  untrustedFolder,
} from "@/modules/chats/domain/chat-home";
import {
  folderWorktree,
  worktreeRequest,
  worktreeFailure,
} from "../domain/chat-worktree.js";
import { ticketPrefill } from "@/modules/chats/domain/chat-links";
import { chatSendFailureCopy } from "@/modules/chats/domain/chat-state";
import {
  useCreateChatMutation,
  useProviderModels,
  useChatRepositoryQuery,
  useFromCardQuery,
} from "@/modules/chats/queries/chats-queries";
import { useChatListQuery } from "@/queries/chat-list-queries";
import {
  useFolderBrowser,
  useWorkspaceFoldersQuery,
} from "@/queries/workspace-folders-queries";

const ENABLED = { enabled: true } as const;

const pickIds = new WeakMap<Window, Map<string, symbol>>();

/** A late send can outlive its composer, but never its tab. */
function draftPickIds(tab: Window) {
  let ids = pickIds.get(tab);
  if (!ids) {
    ids = new Map<string, symbol>();
    pickIds.set(tab, ids);
  }
  return ids;
}

export interface ChatStart {
  folder?: string;
  model?: string;
  effort?: string;
  account?: string;
}

interface ChatHomeContainerProps {
  fromCardId?: string;
  start?: ChatStart;
}

export function ChatHomeContainer({
  fromCardId,
  start,
}: ChatHomeContainerProps) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const fromCardQuery = useFromCardQuery(fromCardId ?? null);
  const fromCard = fromCardQuery.data?.card ?? null;
  const foldersQuery = useWorkspaceFoldersQuery(fromCard?.boardKey ?? boardKey);
  const workspaces = foldersQuery.data?.folders ?? [];
  const chats = useChatListQuery().data ?? [];
  const browser = useFolderBrowser();
  const create = useCreateChatMutation();
  const [pickedFolder, setPickedFolder] = useState<{
    folder: string | null;
  } | null>(start?.folder === undefined ? null : { folder: start.folder });
  const folder =
    pickedFolder === null
      ? fromCard === null
        ? null
        : (workspaces[0] ?? null)
      : pickedFolder.folder;
  const [worktreeFolder, setWorktreeFolder] = useState<string | null>(null);
  const [memory, store] = useLocalStorage(MODEL_MEMORY_KEY, readMemory);
  const draftKey = fromCardId ? `new:${fromCardId}` : "new";
  const tab = globalThis.window;
  const pickKey = "dsp.draft.model." + draftKey;
  const [picked, setPicked] = useState(() => {
    try {
      const raw = tab.sessionStorage.getItem(pickKey);
      if (!raw) return null;
      const stored: unknown = JSON.parse(raw);
      if (
        (fromCardId ||
          hasDraftFilesOrPendingSend(draftKey) ||
          tab.sessionStorage.getItem("dsp.draft." + draftKey)?.trim()) &&
        stored &&
        typeof stored === "object" &&
        "pick" in stored &&
        ("model" in stored ? stored.model : undefined) === start?.model &&
        ("effort" in stored ? stored.effort : undefined) === start?.effort
      )
        return readMemory(stored.pick);
      draftPickIds(tab).delete(pickKey);
      tab.sessionStorage.removeItem(pickKey);
    } catch {
      return null;
    }
    return null;
  });
  function savePick(next: typeof picked) {
    setPicked(next);
    if (next) draftPickIds(tab).set(pickKey, Symbol());
    else draftPickIds(tab).delete(pickKey);
    try {
      if (next) {
        const stored = {
          pick: next,
          model: start?.model,
          effort: start?.effort,
        };
        tab.sessionStorage.setItem(pickKey, JSON.stringify(stored));
      } else tab.sessionStorage.removeItem(pickKey);
    } catch {
      return;
    }
  }
  const [load] = useState(
    () =>
      picked !== null ||
      memory.provider === "codex" ||
      Object.keys(memory.choices).length > 0 ||
      start?.model !== undefined ||
      start?.effort !== undefined,
  );
  const models = useProviderModels(load);

  useEffect(() => {
    if (!models.catalog || models.loading) return;
    const next = pruneMemory(models.catalog, memory);
    if (next !== memory) store(next);
  }, [models.catalog, models.loading, memory, store]);
  const initial = picked ? undefined : start;
  const resolvingLink = initial?.model !== undefined && models.loading;
  const { model, selected } = homePicker(models.catalog);
  const agentLabel = model.agentLabel;
  const codex = model.selection.providerId === "codex";
  const repository = useChatRepositoryQuery(folder);
  const { option, note } = folderWorktree(
    folder,
    repository.data,
    worktreeFolder,
    repository.isError,
    agentLabel,
  );
  const setFolder = (next: string | null) => {
    if (next !== folder) setWorktreeFolder(null);
    setPickedFolder({ folder: next });
  };
  const fromTitle = fromCard?.title;
  const fromDescription = fromCard?.description ?? null;
  const preset = useMemo(
    () =>
      fromTitle === undefined
        ? null
        : {
            text: ticketPrefill({
              title: fromTitle,
              description: fromDescription,
            }),
          },
    [fromTitle, fromDescription],
  );
  const [permissionMode, setPermissionMode] =
    useState<ChatPermissionMode>("ask");
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const [trustAsk, setTrustAsk] = useState<{
    folder: string;
    answer: (ok: boolean) => void;
  } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      trustAsk?.answer(false);
    };
  }, [trustAsk]);
  const askTrust = (path: string) =>
    new Promise<boolean>((resolve) => {
      if (!mounted.current) return resolve(false);
      setTrustAsk({
        folder: path,
        answer: (ok) => {
          setTrustAsk(null);
          resolve(ok);
        },
      });
    });
  const accounts = useAccountsQuery().data?.accounts;
  const [accountId, setAccountId] = useState<string | null>(
    start?.account ?? null,
  );
  const accountView = composerAccountView({
    accounts,
    sessionId: "new",
    accountId: homeAccountId(accounts, accountId),
    pendingId: undefined,
    now: new Date(),
  });
  const account: ComposerAccount | null = accountView.hidden
    ? null
    : {
        options: accountView.options,
        selectedId: accountView.selectedId,
        selectedName: accountView.selectedName,
        pending: false,
        notes: [],
        onPick: setAccountId,
      };
  const choices = folderChoices(workspaces, chats, folder);
  function homePicker(list: ProviderModels[] | undefined) {
    const selected = resolveHomeModel(list, picked ?? memory, initial);
    const catalog = list ?? [];
    const active = catalog.find((p) => p.id === selected.provider);
    const providerId = selected.provider;
    const agentLabel = active?.label ?? providerLabel(providerId);
    const modelState = homeModelState(selected.choice, active?.models);
    const selection = { providerId, modelId: modelState.model };
    const providers = catalogProviders(catalog, selection, modelState.effort);
    if (!active)
      providers.push({
        id: providerId,
        label: agentLabel,
        icon: providerId,
        models: [],
      });
    const model: ComposerModel = {
      agentLabel,
      providers,
      selection,
      disabledReason: null,
      pending: false,
      note: selected.fallback
        ? { text: selected.fallback, error: false }
        : null,
      listMessage: models.listMessage,
      onOpen: () => {
        void models.refresh();
      },
      onPick: (pick) => {
        const id = pick.providerId;
        if (id !== DEFAULT_PROVIDER.id && id !== "codex") return;
        const current =
          id === selected.provider
            ? selected.choice
            : (memory.choices[id] ?? {});
        const choice = catalogChoice(
          pick,
          catalog.find((p) => p.id === id),
          current,
        );
        if (!choice) return;
        setFeedback(null);
        const next = rememberModel(memory, id, choice);
        savePick(next);
        store(next);
      },
    };

    return { model, selected };
  }
  return (
    <ChatHome
      note={note}
      composer={
        <ChatComposer
          runtime="stream"
          draftKey={draftKey}
          state={ENABLED}
          commands={codex ? MODEL_COMMANDS : BUILTIN_COMMANDS}
          pending={
            create.isPending ||
            resolvingLink ||
            homeSendHeld({
              fromCardId,
              folderPicked: pickedFolder !== null,
              cardLoading: fromCardQuery.isLoading,
              foldersLoading: foldersQuery.isLoading,
            })
          }
          feedback={feedback}
          placeholder={`Ask ${agentLabel} anything, or describe a task`}
          model={model}
          account={codex ? null : account}
          preset={preset}
          controls={
            <>
              <ChatFolderControl
                folder={folder}
                option={option}
                onWorktree={(checked) =>
                  setWorktreeFolder(checked ? folder : null)
                }
                workspaces={choices.workspaces}
                recent={choices.recent}
                onPick={setFolder}
                onBrowse={() => browser.onOpenChange(true)}
              />
              <ChatPermissionControl
                mode={codex ? "ask" : permissionMode}
                askOnly={codex}
                onChange={setPermissionMode}
              />
            </>
          }
          onSend={async (text, attachments) => {
            if (resolvingLink) return false;
            const command = resolveCommand(
              text,
              codex ? MODEL_COMMANDS : BUILTIN_COMMANDS,
            );
            if (
              command.kind === "run" &&
              command.item.run === "client" &&
              (command.item.name === "model" || command.item.name === "effort")
            ) {
              if (attachments.length > 0) {
                setFeedback({
                  text: "Send the command without attachments",
                  error: true,
                });
                return false;
              }
              const control =
                models.catalog === undefined
                  ? homePicker(await models.refresh()).model
                  : model;
              const action = clientCommandAction(
                command.item.name,
                command.args,
                control,
              );
              if (action.kind === "pick") {
                setFeedback(null);
                control.onPick(action.pick);
                return true;
              }
              setFeedback({
                text: action.text,
                error: action.kind === "error",
              });
              return false;
            }
            setFeedback(null);
            if (selected.error) {
              setFeedback({ text: selected.error, error: true });
              return false;
            }
            const send = (path: string | null, trustFolder: boolean) =>
              create.mutateAsync(
                worktreeRequest(
                  createChatRequest({
                    text,
                    attachments,
                    folder: path,
                    trustFolder,
                    permissionMode,
                    provider: selected.provider,
                    explicitProvider:
                      picked !== null ||
                      start?.model !== undefined ||
                      start?.effort !== undefined,
                    modelChoice: selected.choice,
                    accountId,
                    fromCardId: fromCard?.id ?? null,
                  }),
                  option?.checked === true,
                ),
              );
            const ids = draftPickIds(tab);
            const sentPick = ids.get(pickKey);
            let result = await send(folder, false);
            const untrusted = untrustedFolder(result);
            if (selected.provider !== "codex" && untrusted !== null) {
              if (!(await askTrust(untrusted))) return false;
              result = await send(untrusted, true);
            }
            if (!result.ok) {
              setFeedback({
                text:
                  worktreeFailure(result.error, 0, result) ??
                  chatSendFailureCopy(result, agentLabel),
                error: true,
              });
              return false;
            }
            if (ids.get(pickKey) === sentPick) savePick(null);
            void router.navigate({
              href: pageLocation(
                { page: "chat", id: result.chat.id },
                boardKey,
              ),
            });
            return true;
          }}
        />
      }
    >
      <FolderBrowserDialog
        {...browser}
        onSelect={(path) => {
          setFolder(path);
          browser.onOpenChange(false);
        }}
      />
      {trustAsk && (
        <ConfirmDialog
          label={TRUST_FOLDER_TITLE}
          title={TRUST_FOLDER_TITLE}
          description={trustFolderBody(trustAsk.folder)}
          descriptionClassName="wrap-anywhere"
          cancelLabel="Cancel"
          confirmLabel="Trust and start"
          pending={false}
          onClose={() => trustAsk.answer(false)}
          onConfirm={() => trustAsk.answer(true)}
        />
      )}
    </ChatHome>
  );
}
