import { useMemo, useState } from "react";
import type { Card as CardModel } from "../../../../shared/types.js";
import { chatEvents } from "@/modules/detail/domain/chat-merge";
import { chatStatus, formatNotice } from "@/modules/detail/domain/chat-view";
import {
  composerState,
  sendFailureCopy,
  UNCONFIRMED_NOTE,
} from "@/modules/detail/domain/composer-state";
import { SessionChat } from "@/modules/detail/components/SessionChat";
import {
  useSendInputMutation,
  useTranscriptQuery,
  useTranscriptStream,
} from "@/modules/detail/queries/transcript-queries";

interface SessionChatContainerProps {
  card: CardModel;
  active: boolean;
  onOpenTerminal: () => void;
}

export function SessionChatContainer({
  card,
  active,
  onOpenTerminal,
}: SessionChatContainerProps) {
  const sessionId = card.activeSessionId;
  const transcript = useTranscriptQuery(card.id, sessionId);
  const live = Boolean(card.tmuxSession) && !card.sessionLost;
  useTranscriptStream(
    card.id,
    sessionId,
    active,
    live,
    transcript.data !== undefined,
  );
  const send = useSendInputMutation();
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const pages = transcript.data?.pages;
  const events = useMemo(() => chatEvents(pages ?? []), [pages]);
  const newest = pages?.[0];

  return (
    <SessionChat
      load={
        sessionId === undefined || transcript.data !== undefined
          ? "success"
          : transcript.isError
            ? "error"
            : "pending"
      }
      found={newest?.found ?? false}
      events={events}
      hasOlder={transcript.hasNextPage}
      loadingOlder={transcript.isFetchingNextPage}
      formatNote={newest === undefined ? null : formatNotice(newest.format)}
      status={chatStatus(card)}
      composer={composerState(card)}
      sendPending={send.isPending}
      sendFeedback={feedback}
      onLoadOlder={() => {
        void transcript.fetchNextPage({ cancelRefetch: false });
      }}
      onRetry={() => {
        void transcript.refetch();
      }}
      onSend={async (text) => {
        setFeedback(null);
        const result = await send.mutateAsync({ cardId: card.id, text });
        if (!result.ok) {
          setFeedback({ text: sendFailureCopy(result), error: true });
          return false;
        }
        if (result.result === "unconfirmed") {
          setFeedback({ text: UNCONFIRMED_NOTE, error: false });
        }
        return true;
      }}
      onOpenTerminal={onOpenTerminal}
    />
  );
}
