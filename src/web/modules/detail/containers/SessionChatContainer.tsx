import { useMemo, useState, type ReactNode } from "react";
import {
  hasLiveSession,
  isStreamCard,
  type StreamAnswer,
} from "../../../../shared/stream-session.js";
import type { Card as CardModel } from "../../../../shared/types.js";
import { chatEvents } from "../../../../shared/chat-merge.js";
import { chatStatus, formatNotice } from "../../../../shared/chat-view.js";
import {
  composerState,
  sendFailureCopy,
  UNCONFIRMED_NOTE,
} from "../../../../shared/composer-state.js";
import {
  accountResultNote,
  composerAccountView,
  type ComposerAccountNote,
} from "../../../../shared/composer-account.js";
import { MOVE_FAILED_NOTE } from "../../../../shared/session-account-view.js";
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
  moveRefusalCopy,
  moveToChatAvailable,
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
  terminalAction,
} from "../../../../shared/stream-chat.js";
import {
  SessionChat,
  type SessionChatStream,
} from "@/components/chat/SessionChat";
import type { ComposerAccount } from "@/components/chat/ComposerAccountControl";
import type { ComposerModel } from "@/components/chat/ComposerModelControl";
import type { MoveToChatBarProps } from "@/components/chat/MoveToChatBar";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { useMoveSessionAccountMutation } from "@/queries/session-account-queries";
import {
  useRefreshSessionModel,
  useMoveToChatMutation,
  useRefreshStreamStatus,
  useSessionModelMutation,
  useSessionModelQuery,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamStatusQuery,
  useStreamTerminalMutation,
} from "@/queries/stream-queries";
import {
  useSendInputMutation,
  useTranscriptQuery,
  useTranscriptStream,
} from "@/queries/transcript-queries";

interface SessionChatContainerProps {
  card: CardModel;
  active: boolean;
  onOpenTerminal: () => void;
  notice?: ReactNode;
  notes?: ReactNode;
}

export function SessionChatContainer({
  card,
  active,
  onOpenTerminal,
  notice = null,
  notes = null,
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
  const composer = composerState(card, status);

  const modelState = useSessionModelQuery(card, active).data;
  const refreshModel = useRefreshSessionModel();
  const chooseModel = useSessionModelMutation();
  const [modelNote, setModelNote] = useState<{
    sessionId: string | undefined;
    note: ComposerModel["note"];
  }>({ sessionId, note: null });

  const accounts = useAccountsQuery().data?.accounts;
  const moveAccount = useMoveSessionAccountMutation();
  const [accountNote, setAccountNote] = useState<{
    sessionId: string | undefined;
    note: ComposerAccountNote | null;
  }>({ sessionId, note: null });

  const [answered, setAnswered] = useState<{
    sessionId: string | undefined;
    answers: Record<string, StreamAnswer>;
  }>({ sessionId, answers: {} });
  const localAnswers =
    answered.sessionId === sessionId ? answered.answers : undefined;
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
          const toolUseId = status?.requests.find(
            (r) => r.id === requestId,
          )?.toolUseId;
          const answeredIn = sessionId;
          void answer
            .mutateAsync({ cardId: card.id, requestId, answer: choice })
            .then((result) => {
              if (!result.ok) {
                setAnswerError({
                  requestId,
                  text: streamActionFailureCopy(result),
                });
                return;
              }
              if (toolUseId === undefined) return;
              setAnswered((prev) => ({
                sessionId: answeredIn,
                answers: {
                  ...(prev.sessionId === answeredIn ? prev.answers : {}),
                  [toolUseId]: choice,
                },
              }));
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
            (modelNote.sessionId === sessionId ? modelNote.note : null) ??
            (modelState.note === undefined
              ? null
              : { text: modelState.note, error: false }),
          onOpen: () => {
            void refreshModel(card.id);
          },
          onPick: (pick) => {
            const choice = pickToChoice(pick, modelState);
            if (choice === null) return;
            const chosenIn = sessionId;
            setModelNote({ sessionId: chosenIn, note: null });
            void chooseModel
              .mutateAsync({ cardId: card.id, choice })
              .then((result) => {
                setModelNote({
                  sessionId: chosenIn,
                  note: result.ok
                    ? { text: modelResultCopy(result.result), error: false }
                    : { text: modelFailureCopy(result), error: true },
                });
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
    accountView.hidden || sessionId === undefined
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
            ...(accountNote.sessionId === sessionId && accountNote.note !== null
              ? [accountNote.note]
              : []),
          ],
          onPick: (id) => {
            const pickedIn = sessionId;
            const name =
              accountView.options.find((o) => o.id === id)?.name ?? "";
            setAccountNote({ sessionId: pickedIn, note: null });
            setModelNote({ sessionId: pickedIn, note: null });
            void moveAccount
              .mutateAsync({
                cardId: card.id,
                accountId: id,
                sessionId: pickedIn,
                pin: true,
              })
              .catch(
                () =>
                  ({
                    ok: false,
                    error: "failed",
                    message: MOVE_FAILED_NOTE.text,
                  }) as const,
              )
              .then((result) => {
                setAccountNote({
                  sessionId: pickedIn,
                  note: accountResultNote(result, name, isStream),
                });
                void refreshModel(card.id);
              });
          },
        };

  return (
    <SessionChat
      sessionId={sessionId}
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
          cardId: card.id,
          text,
          attachments,
        });
        if (isStream) void refreshStream(card.id);
        void refreshModel(card.id);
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
      notice={notice}
      notes={notes}
      stream={stream}
      model={model}
      account={account}
      localAnswers={localAnswers}
      working={isStream ? status?.turn === "running" : card.state === "working"}
      live={live}
      move={move}
    />
  );
}
