import { useMemo, useState } from "react";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import type { Card as CardModel } from "../../../../shared/types.js";
import { chatEvents } from "@/modules/detail/domain/chat-merge";
import { chatStatus, formatNotice } from "@/modules/detail/domain/chat-view";
import {
  composerState,
  sendFailureCopy,
  UNCONFIRMED_NOTE,
} from "@/modules/detail/domain/composer-state";
import {
  moveRefusalCopy,
  moveToChatAvailable,
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
  terminalAction,
} from "@/modules/detail/domain/stream-chat";
import {
  SessionChat,
  type SessionChatStream,
} from "@/modules/detail/components/SessionChat";
import type { MoveToChatBarProps } from "@/modules/detail/components/MoveToChatBar";
import {
  useMoveToChatMutation,
  useRefreshStreamStatus,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamStatusQuery,
  useStreamTerminalMutation,
} from "@/modules/detail/queries/stream-queries";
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
  const live = hasLiveSession(card);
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

  const isStream = isStreamCard(card);
  const status = useStreamStatusQuery(card, active).data;
  const refreshStream = useRefreshStreamStatus();
  const answer = useStreamAnswerMutation();
  const interrupt = useStreamInterruptMutation();
  const fork = useStreamTerminalMutation();
  const [answerError, setAnswerError] =
    useState<SessionChatStream["answerError"]>(null);
  const [forkError, setForkError] = useState<string | null>(null);
  const action = terminalAction(card, status);
  const moveToChat = useMoveToChatMutation();
  const [moveError, setMoveError] = useState<string | null>(null);
  const [offerWhenIdle, setOfferWhenIdle] = useState(false);
  const [moveQueued, setMoveQueued] = useState(false);
  const move: MoveToChatBarProps | null = !moveToChatAvailable(card)
    ? null
    : {
        pending: moveToChat.isPending,
        error: moveError,
        offerWhenIdle,
        queued: moveQueued,
        onMove: (whenIdle) => {
          setMoveError(null);
          void moveToChat
            .mutateAsync({ cardId: card.id, whenIdle })
            .then((result) => {
              if (result.ok) {
                setOfferWhenIdle(false);
                setMoveQueued(result.queued);
                return;
              }
              setOfferWhenIdle(
                result.error === "move-turn-running" ||
                  result.error === "move-turn-unconfirmed",
              );
              setMoveError(moveRefusalCopy(result));
            });
        },
      };

  const pages = transcript.data?.pages;
  const events = useMemo(() => chatEvents(pages ?? []), [pages]);
  const newest = pages?.[0];

  const stream: SessionChatStream | null = !isStream
    ? null
    : {
        requests: card.tmuxSession == null ? (status?.requests ?? []) : [],
        answering: answer.isPending ? answer.variables.requestId : null,
        answerError,
        onAnswer: (requestId, choice) => {
          setAnswerError(null);
          void answer
            .mutateAsync({ cardId: card.id, requestId, answer: choice })
            .then((result) => {
              if (!result.ok) {
                setAnswerError({
                  requestId,
                  text: streamActionFailureCopy(result),
                });
              }
            });
        },
        notice: streamNotice(card, status),
        stop:
          status?.turn === "running" && card.tmuxSession == null
            ? {
                pending: interrupt.isPending,
                onStop: () => {
                  void interrupt.mutateAsync({ cardId: card.id });
                },
              }
            : null,
        hint: queuedHint(status?.queued ?? 0),
        terminalAction: action,
        terminalPending: fork.isPending,
        terminalError: forkError,
        onTerminalAction: () => {
          if (action === null) return;
          setForkError(null);
          void fork
            .mutateAsync({ cardId: card.id, open: action === "continue" })
            .then((result) => {
              if (!result.ok) setForkError(streamActionFailureCopy(result));
            });
        },
      };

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
      composer={composerState(card, status)}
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
        if (isStream) void refreshStream(card.id);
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
      stream={stream}
      live={live}
      move={move}
    />
  );
}
