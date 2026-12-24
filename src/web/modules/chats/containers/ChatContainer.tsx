import { useEffect, useMemo, useRef, useState } from "react";
import type { QueueRow } from "../../../../shared/chat-queue.js";
import type { ChatDetail } from "../../../../shared/chats.js";
import { withPendingSend } from "../../../../shared/chat-groups.js";
import { restoreDraft, unsentPreset } from "@/components/chat/composer-draft";
import { queueTimeline } from "@/components/chat/queued-messages";
import { useChatQueue } from "@/queries/chat-queue-queries";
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
  const queue = useChatQueue(chat.id, sessionId);
  const { chat: session, status } = useSessionChat({
    onRestore: restoreDraft,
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
      id: chat.claudeAccountId,
      pendingId: chat.pendingClaudeAccountId,
      moving: moveAccount.isPending,
      move: (accountId) => moveAccount.mutateAsync({ id: chat.id, accountId }),
    },
  });
  const unsent = queue ? null : (status?.unsent ?? null);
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
  const running = status?.turn === "running";
  const [claim, setClaim] = useState<QueueRow>();
  const timeline = useMemo(
    () =>
      queueTimeline(
        queue?.rows,
        transcriptEvents,
        queue?.hidden,
        running || session.requestOpen,
        claim,
      ),
    [
      queue?.rows,
      transcriptEvents,
      queue?.hidden,
      running,
      session.requestOpen,
      claim,
    ],
  );
  if (claim !== timeline.claim) setClaim(timeline.claim);
  const ended = queue
    ? !!queue.rows?.some((row) => row.id === chat.id)
    : status?.alive === false && status.notice !== null;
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
        queue && (
          <QueuedMessages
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
        )
      }
      found={session.found || first.pending || timeline.pending}
      working={session.working || timeline.starting}
      events={timeline.pending ? timeline.events : first.events}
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
