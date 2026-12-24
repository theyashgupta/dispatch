import { useEffect, useMemo, useRef } from "react";
import type { ChatDetail } from "../../../../shared/chats.js";
import { withPendingSend } from "../../../../shared/chat-groups.js";
import { restoreDraft, unsentPreset } from "@/components/chat/composer-draft";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { SessionChat } from "@/components/chat/SessionChat";
import {
  CHAT_EMPTY,
  chatCard,
  chatNoticeLabel,
  chatSendFailureCopy,
  chatSessionId,
  firstSendPending,
} from "@/modules/chats/domain/chat-state";
import {
  useChatFirstSend,
  useMoveChatAccountMutation,
  useRefreshChat,
} from "@/modules/chats/queries/chats-queries";
import { useSessionChat } from "@/queries/use-session-chat";

const EMPTY_QUEUE = [] as const;
const noop = () => undefined;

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
  const { chat: session, status } = useSessionChat({
    onRestore: restoreDraft,
    owner,
    sessionId: chatSessionId(chat.id),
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
      id: chat.claudeAccountId,
      pendingId: chat.pendingClaudeAccountId,
      moving: moveAccount.isPending,
      move: (accountId) => moveAccount.mutateAsync({ id: chat.id, accountId }),
    },
  });
  const unsent = status?.unsent ?? null;
  const preset = useMemo(() => unsentPreset(unsent), [unsent]);

  const lastTurn = useRef(status?.turn);
  useEffect(() => {
    if (lastTurn.current !== undefined && lastTurn.current !== status?.turn) {
      void refreshChat(chat.id);
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshChat, chat.id]);

  const firstSend = useChatFirstSend(chat.id);
  const firstText = firstSend.text;
  const { events: transcriptEvents, hasOlder } = session;
  const ended = status?.alive === false && status.notice !== null;
  const first = useMemo(() => {
    const pending = firstSendPending(
      firstText,
      transcriptEvents,
      hasOlder,
      ended,
    );
    return {
      pending: pending !== null,
      events: withPendingSend(transcriptEvents, pending),
    };
  }, [transcriptEvents, firstText, hasOlder, ended]);
  const firstLanded =
    firstText !== null && session.load === "success" && !first.pending;
  const forgetFirst = firstSend.forget;
  useEffect(() => {
    if (firstLanded) forgetFirst();
  }, [firstLanded, forgetFirst]);

  return (
    <SessionChat
      {...session}
      notes={
        <QueuedMessages
          rows={EMPTY_QUEUE}
          onSend={noop}
          onSendQueue={noop}
          onRemove={noop}
          onCopy={noop}
          onFocusComposer={noop}
        />
      }
      found={session.found || first.pending}
      events={first.events}
      stream={
        session.stream && {
          ...session.stream,
          noticeLabel: chatNoticeLabel(status),
        }
      }
      live
      preset={preset}
      empty={CHAT_EMPTY}
    />
  );
}
