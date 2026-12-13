import { useMemo, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import type { ChatPermissionMode } from "../../../../shared/chats.js";
import type { SessionModelChoice } from "../../../../shared/session-model.js";
import {
  pickerProviders,
  pickerSelection,
  pickToChoice,
} from "../../../../shared/model-picker.js";
import { pageLocation } from "../../../../shared/route.js";
import { composerAccountView } from "../../../../shared/composer-account.js";
import type { ComposerAccount } from "@/components/chat/ComposerAccountControl";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { ComposerModel } from "@/components/chat/ComposerModelControl";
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
import { ticketPrefill } from "@/modules/chats/domain/chat-links";
import { chatSendFailureCopy } from "@/modules/chats/domain/chat-state";
import {
  useCreateChatMutation,
  useFromCardQuery,
} from "@/modules/chats/queries/chats-queries";
import { useChatListQuery } from "@/queries/chat-list-queries";
import {
  useFolderBrowser,
  useWorkspaceFoldersQuery,
} from "@/queries/workspace-folders-queries";

const ENABLED = { enabled: true } as const;

interface ChatHomeContainerProps {
  fromCardId?: string;
}

export function ChatHomeContainer({ fromCardId }: ChatHomeContainerProps) {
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
  } | null>(null);
  const folder =
    pickedFolder === null
      ? fromCard === null
        ? null
        : (workspaces[0] ?? null)
      : pickedFolder.folder;
  const setFolder = (next: string | null) => setPickedFolder({ folder: next });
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
  const [modelChoice, setModelChoice] = useState<SessionModelChoice>({});
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const [trustAsk, setTrustAsk] = useState<{
    folder: string;
    answer: (ok: boolean) => void;
  } | null>(null);
  const askTrust = (path: string) =>
    new Promise<boolean>((resolve) => {
      setTrustAsk({
        folder: path,
        answer: (ok) => {
          setTrustAsk(null);
          resolve(ok);
        },
      });
    });
  const accounts = useAccountsQuery().data?.accounts;
  const [accountId, setAccountId] = useState<string | null>(null);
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
      composer={
        <ChatComposer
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
          placeholder="Ask Claude anything, or describe a task"
          model={model}
          account={account}
          preset={preset}
          controls={
            <>
              <ChatFolderControl
                folder={folder}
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
            setFeedback(null);
            const send = (picked: string | null, trustFolder: boolean) =>
              create.mutateAsync(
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
              );
            let result = await send(folder, false);
            const untrusted = untrustedFolder(result);
            if (untrusted !== null) {
              if (!(await askTrust(untrusted))) return false;
              result = await send(untrusted, true);
            }
            if (!result.ok) {
              setFeedback({ text: chatSendFailureCopy(result), error: true });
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
