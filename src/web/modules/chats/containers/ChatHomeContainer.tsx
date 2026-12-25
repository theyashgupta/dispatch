import { useEffect, useMemo, useRef, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import type { ChatPermissionMode } from "../../../../shared/chats.js";
import {
  isSessionEffort,
  type SessionModelChoice,
} from "../../../../shared/session-model.js";
import {
  pickerProviders,
  pickerSelection,
  pickToChoice,
  type ComposerModel,
} from "../../../../shared/model-picker.js";
import { clientCommandAction } from "../../../../shared/chat-command-actions.js";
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
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import { ticketPrefill } from "@/modules/chats/domain/chat-links";
import { chatSendFailureCopy } from "@/modules/chats/domain/chat-state";
import {
  useCreateChatMutation,
  useChatRepositoryQuery,
  useFromCardQuery,
} from "@/modules/chats/queries/chats-queries";
import { useChatListQuery } from "@/queries/chat-list-queries";
import {
  useFolderBrowser,
  useWorkspaceFoldersQuery,
} from "@/queries/workspace-folders-queries";

const ENABLED = { enabled: true } as const;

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
  const repository = useChatRepositoryQuery(folder);
  const { option, note } = folderWorktree(
    folder,
    repository.data,
    worktreeFolder,
    repository.isError,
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
  const [modelChoice, setModelChoice] = useState<SessionModelChoice>({
    ...(start?.model === undefined ? {} : { model: start.model }),
    ...(start?.effort !== undefined && isSessionEffort(start.effort)
      ? { effort: start.effort }
      : {}),
  });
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
  const modelState = homeModelState(modelChoice);

  const model: ComposerModel = {
    providers: pickerProviders(modelState),
    selection: pickerSelection(modelState),
    disabledReason: null,
    pending: false,
    note: null,
    onOpen: () => {},
    onPick: (pick) => {
      const choice = pickToChoice(pick, modelState);
      if (choice !== null) setModelChoice((prev) => ({ ...prev, ...choice }));
    },
  };

  return (
    <ChatHome
      note={note}
      composer={
        <ChatComposer
          runtime="stream"
          draftKey={fromCardId ? `new:${fromCardId}` : "new"}
          state={ENABLED}
          pending={
            create.isPending ||
            homeSendHeld({
              fromCardId,
              folderPicked: pickedFolder !== null,
              cardLoading: fromCardQuery.isLoading,
              foldersLoading: foldersQuery.isLoading,
            })
          }
          feedback={feedback}
          placeholder={`Ask ${DEFAULT_AGENT_LABEL} anything, or describe a task`}
          model={model}
          account={account}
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
                mode={permissionMode}
                onChange={setPermissionMode}
              />
            </>
          }
          onSend={async (text, attachments) => {
            const command = resolveCommand(text, BUILTIN_COMMANDS);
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
              const action = clientCommandAction(
                command.item.name,
                command.args,
                model,
              );
              if (action.kind === "pick") {
                setFeedback(null);
                model.onPick(action.pick);
                return true;
              }
              setFeedback({
                text: action.text,
                error: action.kind === "error",
              });
              return false;
            }
            setFeedback(null);
            const send = (picked: string | null, trustFolder: boolean) =>
              create.mutateAsync(
                worktreeRequest(
                  createChatRequest({
                    text,
                    attachments,
                    folder: picked,
                    trustFolder,
                    permissionMode,
                    modelChoice,
                    accountId,
                    fromCardId: fromCard?.id ?? null,
                  }),
                  option?.checked === true,
                ),
              );
            let result = await send(folder, false);
            const untrusted = untrustedFolder(result);
            if (untrusted !== null) {
              if (!(await askTrust(untrusted))) return false;
              result = await send(untrusted, true);
            }
            if (!result.ok) {
              setFeedback({
                text:
                  worktreeFailure(result.error, 0, result) ??
                  chatSendFailureCopy(result),
                error: true,
              });
              return false;
            }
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
