import { useEffect, useMemo, useRef } from "react";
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
import type { ChatDetail } from "../../../../shared/chats.js";
import { withPendingSend } from "../../../../shared/chat-groups.js";
import { restoreDraft } from "@/components/chat/composer-draft";
import { useChatQueue } from "@/queries/chat-queue-queries";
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
  const models = useProviderModels(provider === "codex");
  const firstSend = useChatFirstSend(chat.id);
  const firstText = firstSend.text;
  const {
    chat: session,
    status,
    queueProps,
    transcriptEvents,
    firstEnded: ended,
  } = useSessionChat({
    firstSendId: firstText === null ? undefined : chat.id,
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
      permissionMode: chat.permissionMode,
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
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshChat, chat.id]);

  const { hasOlder } = session;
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
      notes={queueProps && <QueuedMessages {...queueProps} />}
      found={session.found || first.pending}
      working={session.working || first.pending}
      load={first.pending ? "success" : session.load}
      events={
        first.pending
          ? [...first.events, ...session.events.slice(transcriptEvents.length)]
          : session.events
      }
      live
      empty={CHAT_EMPTY}
    />
  );
}
