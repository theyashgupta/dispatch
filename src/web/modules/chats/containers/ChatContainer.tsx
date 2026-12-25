import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import {
  MODEL_MEMORY_KEY,
  TRUST_FOLDER_TITLE,
  trustFolderBody,
  untrustedFolder,
  pruneMemory,
  readMemory,
  rememberModel,
} from "@/modules/chats/domain/chat-home";
import { PanelAlert } from "@/components/chat/PanelNotice";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ChatHandoff } from "@/modules/chats/components/ChatHandoff";
import {
  DEFAULT_PROVIDER,
  providerLabel,
} from "../../../../shared/model-picker.js";
import type { QueueRow } from "../../../../shared/chat-queue.js";
import {
  CHAT_FOLDER_UNTRUSTED,
  type PendingSwitch,
  type ChatDetail,
} from "../../../../shared/chats.js";
import { withPendingSend } from "../../../../shared/chat-groups.js";
import { restoreDraft } from "@/components/chat/composer-draft";
import { queueTimeline } from "@/components/chat/queued-messages";
import { useChatQueue, useRemovedCopies } from "@/queries/chat-queue-queries";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { SessionChat } from "@/components/chat/SessionChat";
import {
  CHAT_EMPTY,
  chatCard,
  chatSendFailureCopy,
  chatSessionId,
  firstSendPending,
} from "@/modules/chats/domain/chat-state";
import {
  useChatFirstSend,
  useProviderModels,
  usePickChatProviderMutation,
  useMoveChatAccountMutation,
  useRefreshChat,
} from "@/modules/chats/queries/chats-queries";
import { useSessionChat } from "@/queries/use-session-chat";

interface ChatContainerProps {
  chat: ChatDetail;
}

export function ChatContainer({ chat }: ChatContainerProps) {
  const owner = useMemo(() => ({ chatId: chat.id }), [chat.id]);
  const refreshChat = useRefreshChat();
  const refresh = () => {
    void refreshChat(chat.id);
  };
  const moveAccount = useMoveChatAccountMutation();
  const sessionId = chatSessionId(chat.id);
  const provider = chat.provider ?? DEFAULT_PROVIDER.id;
  const fallbackAgentLabel = providerLabel(provider);
  const queue = useChatQueue(chat.id, sessionId, fallbackAgentLabel);
  const [memory, store] = useLocalStorage(MODEL_MEMORY_KEY, readMemory);
  const pending = chat.pendingSwitch;
  const selected = pending?.provider ?? provider;
  const other = provider === "codex" ? DEFAULT_PROVIDER.id : "codex";
  const limited = chat.state === "usage_limit_wait";
  const models = useProviderModels(
    provider === "codex" || limited || !!pending,
  );
  const alternative = models.catalog?.find((p) => p.id === other);
  const mutation = usePickChatProviderMutation();
  const [trust, setTrust] = useState<{
    folder: string;
    pick: PendingSwitch;
  } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  function pickProvider(pick: PendingSwitch) {
    if (mutation.isPending) return;
    setTrust(null);
    setPickError(null);
    void mutation.mutateAsync({ id: chat.id, pick }).then((result) => {
      if (!result.ok) {
        const folder = untrustedFolder(result);
        if (folder && pick.provider === "claude" && !pick.trustFolder)
          setTrust({ folder, pick });
        setPickError(
          chatSendFailureCopy(
            result,
            providerLabel(pick.provider),
            providerLabel(provider),
          ),
        );
        return;
      }
      const choice =
        pick.modelChoice ??
        (pick.provider === provider ? chat.modelChoice : undefined);
      store(
        choice?.model
          ? rememberModel(memory, pick.provider, choice)
          : { ...memory, provider: pick.provider },
      );
    });
  }
  const {
    chat: session,
    status,
    switchBlocked,
    clearFeedback,
  } = useSessionChat({
    onRestore: restoreDraft,
    picker: {
      id: provider,
      switchable: true,
      pendingSwitch: pending,
      switching: mutation.isPending,
      memory: memory.choices,
      listMessage: models.listMessage,
      onSwitch: pickProvider,
      onApplied: (choice) => {
        setPickError(null);
        store(rememberModel(memory, provider, choice));
      },
      catalog: models.catalog,
      onOpen: () => {
        void models.refresh();
      },
    },
    owner,
    sessionId,
    queue,
    meters: {
      costUsd: chat.cost,
      budget: null,
      panePercent: null,
      model: chat.modelChoice?.model,
      effort: chat.modelChoice?.effort,
      folder: chat.folder,
      permissionMode: chat.permissionMode,
    },
    cardOf: (turn) => chatCard(chat, turn),
    shown: true,
    isLive: (current) => current?.alive === true,
    showStoredModelNote: false,
    sendFailureText: (failure) =>
      chatSendFailureCopy(
        failure,
        providerLabel(selected),
        pending ? providerLabel(provider) : undefined,
      ),
    onAnswered: refresh,
    onSent: (result) => {
      setPickError(null);
      if (
        !result.ok &&
        result.error === CHAT_FOLDER_UNTRUSTED &&
        pending?.provider === "claude" &&
        !pending.trustFolder
      ) {
        setTrust({ folder: chat.worktree?.repo ?? chat.folder, pick: pending });
      }
      refresh();
    },
    account: {
      hidden: selected === "codex",
      id: chat.claudeAccountId,
      pendingId: chat.pendingClaudeAccountId,
      moving: moveAccount.isPending,
      move: (accountId) => moveAccount.mutateAsync({ id: chat.id, accountId }),
    },
  });

  const agentLabel = status?.agentLabel ?? fallbackAgentLabel;
  const lastTurn = useRef(status?.turn);
  useEffect(() => {
    if (lastTurn.current !== undefined && lastTurn.current !== status?.turn) {
      void refreshChat(chat.id);
      void queue?.refresh(undefined);
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshChat, chat.id, queue]);

  const firstSend = useChatFirstSend(chat.id);
  const firstText = firstSend.text;
  const { events: transcriptEvents, hasOlder } = session;
  const running = status?.turn === "running";
  const [claim, setClaim] = useState<QueueRow[]>([]);
  const missing = claim.map((row) => row.id);
  if (firstText !== null) missing.push(chat.id);
  const removed = useRemovedCopies(
    [...new Set(missing)].filter(
      (id) => queue?.rows && !queue.rows.some((row) => row.id === id),
    ),
  );
  const timeline = queueTimeline(
    queue?.rows,
    transcriptEvents,
    queue?.hidden,
    running || session.requestOpen,
    claim,
    removed,
  );
  if (claim !== timeline.claim) setClaim(timeline.claim);
  const ended =
    removed.includes(chat.id) ||
    !!queue?.rows?.some((row) => row.id === chat.id) ||
    claim.some((row) => row.id === chat.id);
  const first = useMemo(() => {
    const pending = firstSendPending(
      firstText,
      transcriptEvents,
      hasOlder,
      ended,
      firstSend.attachments,
    );
    return {
      pending: pending !== null,
      events: withPendingSend(transcriptEvents, pending),
    };
  }, [transcriptEvents, firstText, hasOlder, ended, firstSend.attachments]);
  const firstLanded =
    firstText !== null && session.load === "success" && !first.pending;
  const forgetFirst = firstSend.forget;
  useEffect(() => {
    if (firstLanded) forgetFirst();
  }, [firstLanded, forgetFirst]);

  return (
    <SessionChat
      {...session}
      firstPreviews={first.pending ? firstSend.previews : undefined}
      agentLabel={agentLabel}
      notes={
        <>
          {queue && (
            <QueuedMessages
              agentLabel={agentLabel}
              rows={timeline.rows}
              running={running}
              onSend={(row) => queue.mutate({ action: "send", row })}
              onSendQueue={(row) => queue.mutate({ action: "release", row })}
              onRemove={(row) => queue.mutate({ action: "remove", row })}
              onCopy={(text) => void navigator.clipboard.writeText(text)}
              onFocusComposer={() =>
                document
                  .querySelector<HTMLTextAreaElement>("[data-composer]")
                  ?.focus()
              }
            />
          )}
          {pickError && <PanelAlert>{pickError}</PanelAlert>}
          <ChatHandoff
            from={providerLabel(provider)}
            to={alternative?.label ?? providerLabel(other)}
            pending={!!pending}
            limited={limited}
            ready={alternative?.state === "ready" && !models.loading}
            disabledReason={
              mutation.isPending
                ? "Saving the provider selection…"
                : switchBlocked
            }
            onPick={() => {
              clearFeedback();
              if (pending) pickProvider({ provider });
              else
                pickProvider({
                  provider: other,
                  modelChoice: pruneMemory(models.catalog ?? [], memory)
                    .choices[other],
                });
            }}
          />
          {trust && (
            <ConfirmDialog
              label={TRUST_FOLDER_TITLE}
              title={TRUST_FOLDER_TITLE}
              description={trustFolderBody(trust.folder)}
              descriptionClassName="wrap-anywhere"
              cancelLabel="Cancel"
              confirmLabel="Trust and start"
              pending={mutation.isPending}
              onClose={() => setTrust(null)}
              onConfirm={() => {
                clearFeedback();
                pickProvider({ ...trust.pick, trustFolder: true });
              }}
            />
          )}
        </>
      }
      found={session.found || first.pending || timeline.pending}
      working={session.working || timeline.starting || first.pending}
      load={timeline.pending || first.pending ? "success" : session.load}
      events={
        first.pending
          ? [...first.events, ...timeline.events.slice(transcriptEvents.length)]
          : timeline.events
      }
      live
      empty={CHAT_EMPTY}
    />
  );
}
