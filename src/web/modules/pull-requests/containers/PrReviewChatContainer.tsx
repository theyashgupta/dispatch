import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { restoreDraft } from "@/components/chat/composer-draft";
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
  const { chat, status } = useSessionChat({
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
    sessionId: `review:${session.id}`,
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
  const unsent = status?.unsent ?? null;
  const unsentPreset = useMemo(
    () => (unsent ? { text: unsent, serverUnsent: true } : null),
    [unsent],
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
      agentLabel={session.agentLabel}
      notes={
        cappedAt === run.capUsd && live ? (
          <div className="flex flex-wrap items-center gap-2">{raiseCap}</div>
        ) : null
      }
      live={live}
      preset={preset ?? unsentPreset}
      escapeToLog
    />
  );
}
