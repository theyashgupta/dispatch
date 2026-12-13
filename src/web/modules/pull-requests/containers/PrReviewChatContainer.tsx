import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import { chatEvents } from "../../../../shared/chat-merge.js";
import { chatStatus, formatNotice } from "../../../../shared/chat-view.js";
import {
  accountResultNote,
  composerAccountView,
  type ComposerAccountNote,
} from "../../../../shared/composer-account.js";
import { MOVE_FAILED_NOTE } from "../../../../shared/session-account-view.js";
import {
  composerState,
  sendFailureCopy,
  UNCONFIRMED_NOTE,
} from "../../../../shared/composer-state.js";
import {
  modelDisabledReason,
  modelFailureCopy,
  modelResultCopy,
} from "../../../../shared/composer-model.js";
import {
  pickerProviders,
  pickerSelection,
  pickToChoice,
} from "../../../../shared/model-picker.js";
import {
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
} from "../../../../shared/stream-chat.js";
import {
  SessionChat,
  type SessionChatStream,
} from "@/components/chat/SessionChat";
import type { ComposerAccount } from "@/components/chat/ComposerAccountControl";
import type { ComposerModel } from "@/components/chat/ComposerModelControl";
import {
  reviewChatCard,
  showsReviewAccount,
} from "@/modules/pull-requests/domain/pr-review";
import {
  useMoveReviewAccountMutation,
  useRefreshPrReview,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { useAccountsQuery } from "@/queries/accounts-queries";
import {
  useRefreshSessionModel,
  useRefreshStreamStatus,
  useSessionModelMutation,
  useSessionModelQuery,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamStatusQuery,
} from "@/queries/stream-queries";
import {
  useSendInputMutation,
  useTranscriptQuery,
  useTranscriptStream,
} from "@/queries/transcript-queries";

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
  const sessionId = `review:${session.id}`;
  const base = reviewChatCard(session, undefined);
  const status = useStreamStatusQuery(base, shown, owner).data;
  const card = reviewChatCard(session, status?.turn);
  const unsent = status?.unsent ?? null;
  const unsentPreset = useMemo(
    () => (unsent ? { text: unsent } : null),
    [unsent],
  );
  const live = session.state !== "stopped";
  const starting = session.state === "starting";
  const readId = starting ? undefined : sessionId;

  const transcript = useTranscriptQuery(owner, readId);
  useTranscriptStream(
    owner,
    readId,
    shown,
    live,
    transcript.data !== undefined,
  );
  const send = useSendInputMutation();
  const refreshStream = useRefreshStreamStatus();
  const refreshReview = useRefreshPrReview();
  const answer = useStreamAnswerMutation();
  const interrupt = useStreamInterruptMutation();
  const modelState = useSessionModelQuery(card, shown, owner).data;
  const refreshModel = useRefreshSessionModel();
  const chooseModel = useSessionModelMutation();
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const [cappedAt, setCappedAt] = useState<number | null>(null);
  const [answerError, setAnswerError] =
    useState<SessionChatStream["answerError"]>(null);
  const [answers, setAnswers] = useState<Record<string, StreamAnswer>>({});
  const [modelNote, setModelNote] = useState<ComposerModel["note"]>(null);
  const accounts = useAccountsQuery().data?.accounts;
  const moveAccount = useMoveReviewAccountMutation();
  const [accountNote, setAccountNote] = useState<ComposerAccountNote | null>(
    null,
  );
  const composer = gone
    ? {
        enabled: false,
        reason: `The pull request is ${gone} on GitHub.`,
        permission: false,
      }
    : composerState(card, status);
  const lastTurn = useRef(status?.turn);
  useEffect(() => {
    if (lastTurn.current === "running" && status?.turn !== "running") {
      void refreshReview(session.id);
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshReview, session.id]);

  const pages = transcript.data?.pages;
  const events = useMemo(() => chatEvents(pages ?? []), [pages]);
  const newest = pages?.[0];

  const stream: SessionChatStream = {
    requests: status?.requests ?? [],
    answering: answer.isPending ? answer.variables.requestId : null,
    answerError,
    onAnswer: (requestId, choice) => {
      setAnswerError(null);
      const toolUseId = status?.requests.find(
        (r) => r.id === requestId,
      )?.toolUseId;
      void answer
        .mutateAsync({ cardId: owner, requestId, answer: choice })
        .then((result) => {
          if (!result.ok) {
            setAnswerError({
              requestId,
              text: streamActionFailureCopy(result),
            });
            return;
          }
          if (toolUseId !== undefined) {
            setAnswers((prev) => ({ ...prev, [toolUseId]: choice }));
          }
        });
    },
    notice: streamNotice(card, status),
    stop:
      status?.turn === "running"
        ? {
            pending: interrupt.isPending,
            onStop: () => {
              void interrupt.mutateAsync({ cardId: owner });
            },
          }
        : null,
    hint: queuedHint(status?.queued ?? 0),
    terminalAction: null,
    terminalPending: false,
    terminalError: null,
    onTerminalAction: () => {},
  };

  const model: ComposerModel | null =
    modelState === undefined
      ? null
      : {
          providers: pickerProviders(modelState),
          selection: pickerSelection(modelState),
          disabledReason: modelDisabledReason({
            composer,
            turnRunning: status?.turn === "running",
            busy: modelState.busy,
          }),
          pending: chooseModel.isPending,
          note:
            modelNote ??
            (modelState.note === undefined
              ? null
              : { text: modelState.note, error: false }),
          onOpen: () => {
            void refreshModel(owner);
          },
          onPick: (pick) => {
            const choice = pickToChoice(pick, modelState);
            if (choice === null) return;
            setModelNote(null);
            void chooseModel
              .mutateAsync({ cardId: owner, choice })
              .then((result) => {
                setModelNote(
                  result.ok
                    ? { text: modelResultCopy(result.result), error: false }
                    : { text: modelFailureCopy(result), error: true },
                );
              });
          },
        };

  const accountView = composerAccountView({
    accounts,
    sessionId,
    accountId: card.claudeAccountId,
    pendingId: card.pendingClaudeAccountId,
    now: new Date(),
  });
  const account: ComposerAccount | null =
    accountView.hidden || !showsReviewAccount(session)
      ? null
      : {
          options: accountView.options,
          selectedId: accountView.selectedId,
          selectedName: accountView.selectedName,
          pending: moveAccount.isPending,
          notes: [
            ...(accountView.pendingLine === null
              ? []
              : [{ text: accountView.pendingLine, error: false }]),
            ...(accountNote === null ? [] : [accountNote]),
          ],
          onPick: (id) => {
            const name =
              accountView.options.find((o) => o.id === id)?.name ?? "";
            setAccountNote(null);
            setModelNote(null);
            void moveAccount
              .mutateAsync({ id: session.id, accountId: id })
              .catch(
                () =>
                  ({
                    ok: false,
                    error: "failed",
                    message: MOVE_FAILED_NOTE.text,
                  }) as const,
              )
              .then((result) => {
                setAccountNote(accountResultNote(result, name, true));
              });
          },
        };

  return (
    <SessionChat
      sessionId={sessionId}
      load={
        starting
          ? "pending"
          : transcript.data !== undefined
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
      composer={composer}
      sendPending={send.isPending}
      sendFeedback={feedback}
      onLoadOlder={() => {
        void transcript.fetchNextPage({ cancelRefetch: false });
      }}
      onRetry={() => {
        void transcript.refetch();
      }}
      onSend={async (text, attachments) => {
        setFeedback(null);
        const result = await send.mutateAsync({
          cardId: owner,
          text,
          attachments,
        });
        void refreshStream(owner);
        void refreshModel(owner);
        void refreshReview(session.id);
        if (!result.ok) {
          setCappedAt(result.error === "cap-reached" ? run.capUsd : null);
          setFeedback({ text: sendFailureCopy(result), error: true });
          return false;
        }
        setCappedAt(null);
        if (result.result === "unconfirmed") {
          setFeedback({ text: UNCONFIRMED_NOTE, error: false });
        }
        return true;
      }}
      notes={
        cappedAt === run.capUsd && live ? (
          <div className="flex flex-wrap items-center gap-2">{raiseCap}</div>
        ) : null
      }
      stream={stream}
      model={model}
      account={account}
      localAnswers={answers}
      working={status?.turn === "running"}
      live={live}
      preset={preset ?? unsentPreset}
      escapeToLog
    />
  );
}
