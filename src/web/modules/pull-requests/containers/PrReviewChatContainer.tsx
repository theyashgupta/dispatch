import { useReviewChatPreset } from "./use-review-chat-preset.js";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { restoreDraft } from "@/components/chat/composer-draft";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { useChatQueue } from "@/queries/chat-queue-queries";
import { isStreamCard } from "../../../../shared/stream-session.js";
import { SessionChat } from "@/components/chat/SessionChat";
import {
  reviewChatCard,
  showsReviewAccount,
} from "@/modules/pull-requests/domain/pr-review";
import {
  useMoveReviewAccountMutation,
  useRefreshPrReview,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { useSessionChat } from "@/queries/use-session-chat";

interface PrReviewChatContainerProps {
  session: PrReviewSession;
  run: ReviewRun;
  shown: boolean;
  raiseCap: ReactNode;
  preset: { text: string } | null;
  gone: "merged" | "closed" | null;
}

export function PrReviewChatContainer({
  session,
  run,
  shown,
  raiseCap,
  preset,
  gone,
}: PrReviewChatContainerProps) {
  const owner = useMemo(() => ({ reviewId: session.id }), [session.id]);
  const live = session.state !== "stopped";
  const refreshReview = useRefreshPrReview();
  const moveAccount = useMoveReviewAccountMutation();
  const [cappedAt, setCappedAt] = useState<number | null>(null);
  const costUsd = run.costUsd + (session.turnCostUsd ?? 0);
  const sessionId = `review:${session.id}`;
  const stream = isStreamCard(reviewChatCard(session, undefined));
  const queue = useChatQueue(
    session.id,
    stream ? sessionId : undefined,
    session.agentLabel,
  );
  const { chat, status, queueProps } = useSessionChat({
    queue,
    onRestore: restoreDraft,
    meters: {
      costUsd,
      budget: { spent: costUsd, limit: run.capUsd },
      panePercent: null,
      model: session.modelChoice?.model ?? run.model,
      effort: session.modelChoice?.effort ?? run.effort,
      folder: session.worktreePath,
    },
    owner,
    sessionId,
    cardOf: (turn) => reviewChatCard(session, turn),
    shown,
    isLive: () => live,
    starting: session.state === "starting",
    closed: gone
      ? {
          enabled: false,
          reason: `The pull request is ${gone} on GitHub.`,
          permission: false,
        }
      : null,
    onSent: (result) => {
      void refreshReview(session.id);
      setCappedAt(
        !result.ok && result.error === "cap-reached" ? run.capUsd : null,
      );
    },
    account: {
      id: session.claudeAccountId,
      pendingId: session.pendingClaudeAccountId,
      hidden: !showsReviewAccount(session),
      moving: moveAccount.isPending,
      move: (accountId) =>
        moveAccount.mutateAsync({ id: session.id, accountId }),
    },
  });
  const chatPreset = useReviewChatPreset(stream ? undefined : status, preset);
  const capped = queueProps?.rows.some(
    (row) =>
      (row.state === "held" || row.state === "failed") &&
      (row.reason === "cap-reached" ||
        row.reason === "the spend cap was reached"),
  );

  const lastTurn = useRef(status?.turn);
  useEffect(() => {
    if (lastTurn.current === "running" && status?.turn !== "running") {
      void refreshReview(session.id);
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshReview, session.id]);

  return (
    <SessionChat
      {...chat}
      agentLabel={status?.agentLabel ?? session.agentLabel}
      notes={
        <>
          {live && (capped || cappedAt === run.capUsd) && (
            <div className="flex flex-wrap items-center gap-2">{raiseCap}</div>
          )}
          {queueProps && <QueuedMessages {...queueProps} />}
        </>
      }
      live={live}
      preset={chatPreset}
      escapeToLog
    />
  );
}
