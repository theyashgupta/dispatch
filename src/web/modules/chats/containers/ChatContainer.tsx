import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import {
  MODEL_MEMORY_KEY,
  readMemory,
  rememberModel,
} from "@/modules/chats/domain/chat-home";
import {
  DEFAULT_PROVIDER,
  providerLabel,
} from "../../../../shared/model-picker.js";
import type { QueueRow } from "../../../../shared/chat-queue.js";
import {
  ChatPermissionControl,
  ChatPermissionStatus,
} from "@/modules/chats/components/ChatPermissionControl";
import {
  CHAT_PERMISSION_BUSY,
  CHAT_PERMISSION_WAIT,
  chatPermissionMode,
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
  chatMark,
  chatSendFailureCopy,
  chatSessionId,
  withPermissionChanges,
  firstSendPending,
} from "@/modules/chats/domain/chat-state";
import {
  useChatFirstSend,
  useProviderModels,
  useMoveChatAccountMutation,
  usePermissionMutation,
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
  const permission = usePermissionMutation();
  const moveAccount = useMoveChatAccountMutation();
  const sessionId = chatSessionId(chat.id);
  const provider = chat.provider ?? DEFAULT_PROVIDER.id;
  const fallbackAgentLabel = providerLabel(provider);
  const queue = useChatQueue(chat.id, sessionId, fallbackAgentLabel);
  const [memory, store] = useLocalStorage(MODEL_MEMORY_KEY, readMemory);
  const models = useProviderModels(provider === "codex");
  const { chat: session, status } = useSessionChat({
    onRestore: restoreDraft,
    picker: {
      id: provider,
      onApplied: (choice) => store(rememberModel(memory, provider, choice)),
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
      permissionMode: chatPermissionMode(chat.permissionMode),
    },
    cardOf: (turn) => chatCard(chat, turn),
    shown: true,
    isLive: (current) => current?.alive === true,
    showStoredModelNote: false,
    sendFailureText: chatSendFailureCopy,
    onAnswered: refresh,
    onSent: refresh,
    account: {
      hidden: provider === "codex",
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

  const waiting =
    session.sendPending ||
    timeline.starting ||
    first.pending ||
    (status?.queued ?? 0) > 0;
  const busy =
    running ||
    session.requestOpen ||
    (!status && chatMark(chat.state) !== null);
  const reason =
    provider === "codex"
      ? undefined
      : busy
        ? CHAT_PERMISSION_BUSY
        : waiting
          ? CHAT_PERMISSION_WAIT
          : undefined;
  const failed = permission.isError || permission.data?.ok === false;
  const clearRefusal = useEffectEvent(() => {
    if (failed) permission.reset();
  });
  useEffect(() => {
    clearRefusal();
  }, [
    chat.id,
    status?.turn,
    status?.queued,
    busy,
    waiting,
    session.requestOpen,
  ]);
  return (
    <SessionChat
      {...session}
      controls={
        <ChatPermissionControl
          mode={chat.permissionMode}
          askOnly={provider === "codex"}
          disabled={permission.isPending || !!reason}
          onOpen={refresh}
          onChange={(permissionMode) =>
            permission.mutate(
              { id: chat.id, permissionMode },
              {
                onSuccess: (result) => {
                  if (!result.ok) refresh();
                },
                onError: refresh,
              },
            )
          }
        />
      }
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
          <ChatPermissionStatus
            saving={permission.isPending}
            reason={reason}
            errorCode={
              permission.data?.ok === false ? permission.data.error : null
            }
            failed={failed}
          />
        </>
      }
      found={
        session.found ||
        first.pending ||
        timeline.pending ||
        !!chat.permissionChanges?.length
      }
      working={session.working || timeline.starting || first.pending}
      load={timeline.pending || first.pending ? "success" : session.load}
      events={withPermissionChanges(
        first.pending
          ? [...first.events, ...timeline.events.slice(transcriptEvents.length)]
          : timeline.events,
        chat.permissionChanges,
        hasOlder,
      )}
      live
      empty={CHAT_EMPTY}
    />
  );
}
