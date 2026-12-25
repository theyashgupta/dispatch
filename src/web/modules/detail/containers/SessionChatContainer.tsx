import { useSessionChatPreset } from "./use-session-chat-preset.js";
import { useSessionRestart } from "./use-session-restart.js";
import { RestartNotice } from "@/modules/detail/components/RestartNotice";
import { useState, type ReactNode } from "react";
import { parkedSessionNotice, showMoveToChat } from "../domain/session-flow";
import { cardAgentLabel } from "../domain/pause-copy.js";
import { activeSessionView } from "../../../../shared/active-session.js";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import type { Card as CardModel } from "../../../../shared/types.js";
import {
  moveRefusalCopy,
  streamActionFailureCopy,
  terminalAction,
} from "../../../../shared/stream-chat.js";
import { restoreDraft } from "@/components/chat/composer-draft";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { useChatQueue } from "@/queries/chat-queue-queries";
import { SessionChat } from "@/components/chat/SessionChat";
import type { MoveToChatBarProps } from "@/components/chat/MoveToChatBar";
import { useMoveSessionAccountMutation } from "@/queries/session-account-queries";
import {
  useMoveToChatMutation,
  useRefreshSessionModel,
  useStreamTerminalMutation,
} from "@/queries/stream-queries";
import { useOrchestrationSummaryQuery } from "@/queries/orchestration-summary-queries";
import { useSessionChat } from "@/queries/use-session-chat";

interface SessionChatContainerProps {
  card: CardModel;
  active: boolean;
  resuming: boolean;
  onDraftChange: (present: boolean) => void;
  onOpenTerminal: () => void;
  notice?: ReactNode;
  notes?: ReactNode;
}

export function SessionChatContainer(props: SessionChatContainerProps) {
  const { card } = props;
  const id = activeSessionView(card)?.id;
  return <CardChat key={isStreamCard(card) ? id : "terminal"} {...props} />;
}

function CardChat({
  card,
  active,
  resuming,
  onDraftChange,
  onOpenTerminal,
  notice = null,
  notes = null,
}: SessionChatContainerProps) {
  const session = activeSessionView(card);
  const sessionId = session?.id;
  const live = hasLiveSession(card);
  const moveAccount = useMoveSessionAccountMutation();
  const refreshModel = useRefreshSessionModel();
  const summary = useOrchestrationSummaryQuery(
    card.boardKey,
    card.source === "group" && active,
  );
  const group = summary.data?.groups.find((g) => g.cardId === card.id);
  const queue = useChatQueue(
    card.id,
    isStreamCard(card) ? sessionId : undefined,
    cardAgentLabel(card),
  );
  const { chat, status, questionOpen, queueProps } = useSessionChat({
    queue,
    onRestore: restoreDraft,
    composerHidden: notice != null,
    meters: {
      costUsd: session?.cost ?? null,
      panePercent: session?.contextPercent ?? null,
      budget:
        group?.budget == null
          ? null
          : { spent: group.cost, limit: group.budget },
      model: session?.model,
      branch: card.branch,
      folder: card.workspacePath,
    },
    owner: card.id,
    sessionId,
    cardOf: () => card,
    shown: active,
    isLive: () => live,
    onOpenTerminal,
    account: {
      id: card.claudeAccountId,
      pendingId: card.pendingClaudeAccountId,
      moving: moveAccount.isPending,
      move: (accountId) =>
        moveAccount
          .mutateAsync({ cardId: card.id, accountId, sessionId, pin: true })
          .finally(() => {
            void refreshModel(card.id);
          }),
    },
  });

  const preset = useSessionChatPreset(card, sessionId, status);
  const restart = useSessionRestart(card, live);
  const fork = useStreamTerminalMutation();
  const [forkError, setForkError] = useState<string | null>(null);
  const action =
    cardAgentLabel(card) === "Codex" ? null : terminalAction(card, status);

  const moveToChat = useMoveToChatMutation();
  const [moveError, setMoveError] = useState<string | null>(null);
  const [offerWhenIdle, setOfferWhenIdle] = useState(false);
  const [moveQueued, setMoveQueued] = useState(false);
  const move: MoveToChatBarProps | null = !showMoveToChat(card, questionOpen)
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

  return (
    <SessionChat
      {...chat}
      preset={preset}
      agentLabel={status?.agentLabel ?? cardAgentLabel(card)}
      composer={
        chat.composer.enabled
          ? {
              ...chat.composer,
              parkedNotice: parkedSessionNotice(
                card,
                resuming || chat.sendPending,
              ),
            }
          : chat.composer
      }
      onDraftChange={onDraftChange}
      stream={
        chat.stream === null
          ? null
          : {
              ...chat.stream,
              terminalAction: action,
              terminalPending: fork.isPending,
              terminalError: forkError,
              onTerminalAction: () => {
                if (action === null) return;
                setForkError(null);
                void fork
                  .mutateAsync({ cardId: card.id, open: action === "continue" })
                  .then((result) => {
                    if (!result.ok)
                      setForkError(streamActionFailureCopy(result));
                  });
              },
            }
      }
      onOpenTerminal={onOpenTerminal}
      notice={notice}
      notes={
        <>
          {notes}
          {restart && <RestartNotice {...restart} />}
          {queueProps && <QueuedMessages {...queueProps} />}
        </>
      }
      live={live}
      move={move}
    />
  );
}
