import { useMemo, useState } from "react";
import { chatEvents } from "../../shared/chat-merge.js";
import { chatStatus, formatNotice } from "../../shared/chat-view.js";
import {
  accountResultNote,
  composerAccountView,
  type ComposerAccount,
  type ComposerAccountNote,
} from "../../shared/composer-account.js";
import {
  modelDisabledReason,
  modelFailureCopy,
  modelResultCopy,
} from "../../shared/composer-model.js";
import {
  composerState,
  sendFailureCopy,
  UNCONFIRMED_NOTE,
  type ComposerState,
  type SendFailure,
} from "../../shared/composer-state.js";
import {
  pickerProviders,
  pickerSelection,
  pickToChoice,
  type ComposerModel,
} from "../../shared/model-picker.js";
import {
  MOVE_FAILED_NOTE,
  type MoveSessionAccountResult,
} from "../../shared/session-account-view.js";
import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import {
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
  type SessionChatStream,
} from "../../shared/stream-chat.js";
import {
  isStreamCard,
  type StreamAnswer,
  type StreamStatus,
} from "../../shared/stream-session.js";
import type { Card } from "../../shared/types.js";
import { useAccountsQuery } from "./accounts-queries.js";
import {
  useRefreshSessionModel,
  useRefreshStreamStatus,
  useSessionModelMutation,
  useSessionModelQuery,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamStatusQuery,
} from "./stream-queries.js";
import type { ChatOwner, SendInputResult } from "./transcript-api.js";
import {
  useSendInputMutation,
  useTranscriptQuery,
  useTranscriptActivity,
  useTranscriptStream,
} from "./transcript-queries.js";

type ChatCard = Pick<
  Card,
  | "id"
  | "state"
  | "stateReason"
  | "paused"
  | "tmuxSession"
  | "sessionRuntime"
  | "sessionLost"
  | "sessions"
  | "activeSessionId"
  | "claudeAccountId"
>;

interface SessionChatInput {
  owner: ChatOwner;
  sessionId: string | undefined;
  cardOf: (turn: StreamStatus["turn"] | undefined) => ChatCard;
  shown: boolean;
  isLive: (status: StreamStatus | undefined) => boolean;
  starting?: boolean;
  closed?: ComposerState | null;
  showStoredModelNote?: boolean;
  sendFailureText?: (failure: SendFailure) => string;
  onAnswered?: () => void;
  onSent?: (result: SendInputResult) => void;
  account: {
    id: string | undefined;
    pendingId: string | undefined;
    hidden?: boolean;
    moving: boolean;
    move: (accountId: string) => Promise<MoveSessionAccountResult>;
  };
}

/**
 * Compose the state and handlers of one session chat: transcript, requests, send, model and account.
 *
 * @remarks The card, plain and review chats all call this hook, so a chat behavior is written once.
 * `owner` must keep its identity across renders, or the transcript stream reopens.
 */
export function useSessionChat({
  owner,
  sessionId,
  cardOf,
  shown,
  isLive,
  starting = false,
  closed = null,
  showStoredModelNote = true,
  sendFailureText = sendFailureCopy,
  onAnswered,
  onSent,
  account: accountInput,
}: SessionChatInput) {
  const status = useStreamStatusQuery(cardOf(undefined), shown, owner).data;
  const card = cardOf(status?.turn);
  const isStream = isStreamCard(card);
  const running = status?.turn === "running";
  const inTerminal = card.tmuxSession != null;
  const composer = closed ?? composerState(card, status);

  const readId = starting ? undefined : sessionId;
  const transcript = useTranscriptQuery(owner, readId);
  useTranscriptStream(
    owner,
    readId,
    shown,
    isLive(status),
    transcript.data !== undefined,
  );
  const activity = useTranscriptActivity(owner, readId);
  const pages = transcript.data?.pages;
  const events = useMemo(() => chatEvents(pages ?? []), [pages]);
  const newest = pages?.[0];

  const send = useSendInputMutation();
  const refreshStream = useRefreshStreamStatus();
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const answer = useStreamAnswerMutation();
  const interrupt = useStreamInterruptMutation();
  const [answerError, setAnswerError] =
    useState<SessionChatStream["answerError"]>(null);
  const [answered, setAnswered] = useState<{
    sessionId: string | undefined;
    answers: Record<string, StreamAnswer>;
  }>({ sessionId, answers: {} });

  const modelState = useSessionModelQuery(card, shown, owner).data;
  const refreshModel = useRefreshSessionModel();
  const chooseModel = useSessionModelMutation();
  const [modelNote, setModelNote] = useState<{
    sessionId: string | undefined;
    note: ComposerModel["note"];
  }>({ sessionId, note: null });

  const accounts = useAccountsQuery().data?.accounts;
  const [accountNote, setAccountNote] = useState<{
    sessionId: string | undefined;
    note: ComposerAccountNote | null;
  }>({ sessionId, note: null });

  const stream: SessionChatStream | null = !isStream
    ? null
    : {
        requests: inTerminal ? [] : (status?.requests ?? []),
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
              onAnswered?.();
              if (!result.ok) {
                setAnswerError({
                  requestId,
                  text: streamActionFailureCopy(result),
                });
                return;
              }
              if (toolUseId === undefined) return;
              setAnswered((prev) => ({
                sessionId,
                answers: {
                  ...(prev.sessionId === sessionId ? prev.answers : {}),
                  [toolUseId]: choice,
                },
              }));
            });
        },
        notice: streamNotice(card, status),
        stop:
          running && !inTerminal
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

  const storedNote = showStoredModelNote ? modelState?.note : undefined;
  const model: ComposerModel | null =
    modelState === undefined
      ? null
      : {
          providers: pickerProviders(modelState),
          selection: pickerSelection(modelState),
          disabledReason: modelDisabledReason({
            composer,
            turnRunning: running,
            busy: modelState.busy,
          }),
          pending: chooseModel.isPending,
          note:
            (modelNote.sessionId === sessionId ? modelNote.note : null) ??
            (storedNote === undefined
              ? null
              : { text: storedNote, error: false }),
          onOpen: () => {
            void refreshModel(owner);
          },
          onPick: (pick) => {
            const choice = pickToChoice(pick, modelState);
            if (choice === null) return;
            setModelNote({ sessionId, note: null });
            void chooseModel
              .mutateAsync({ cardId: owner, choice })
              .then((result) => {
                setModelNote({
                  sessionId,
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
    accountId: accountInput.id,
    pendingId: accountInput.pendingId,
    now: new Date(),
  });
  const account: ComposerAccount | null =
    accountView.hidden || accountInput.hidden === true
      ? null
      : {
          options: accountView.options,
          selectedId: accountView.selectedId,
          selectedName: accountView.selectedName,
          pending: accountInput.moving,
          notes: [
            ...(accountView.pendingLine === null
              ? []
              : [{ text: accountView.pendingLine, error: false }]),
            ...(accountNote.sessionId === sessionId && accountNote.note !== null
              ? [accountNote.note]
              : []),
          ],
          onPick: (id) => {
            const name =
              accountView.options.find((o) => o.id === id)?.name ?? "";
            setAccountNote({ sessionId, note: null });
            setModelNote({ sessionId, note: null });
            void accountInput
              .move(id)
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
                  sessionId,
                  note: accountResultNote(result, name, isStream),
                });
              });
          },
        };

  const load: "pending" | "error" | "success" = starting
    ? "pending"
    : sessionId === undefined || transcript.data !== undefined
      ? "success"
      : transcript.isError
        ? "error"
        : "pending";

  return {
    card,
    status,
    chat: {
      sessionId,
      load,
      found: newest?.found ?? false,
      events,
      hasOlder: transcript.hasNextPage,
      loadingOlder: transcript.isFetchingNextPage,
      formatNote: newest === undefined ? null : formatNotice(newest.format),
      status: chatStatus(card),
      composer,
      sendPending: send.isPending,
      sendFeedback: feedback,
      onLoadOlder: () => {
        void transcript.fetchNextPage({ cancelRefetch: false });
      },
      onRetry: () => {
        void transcript.refetch();
      },
      onSend: async (text: string, attachments: SessionAttachmentUpload[]) => {
        setFeedback(null);
        const result = await send.mutateAsync({
          cardId: owner,
          text,
          attachments,
        });
        if (isStream) void refreshStream(owner);
        void refreshModel(owner);
        onSent?.(result);
        if (!result.ok) {
          setFeedback({ text: sendFailureText(result), error: true });
          return false;
        }
        if (result.result === "unconfirmed") {
          setFeedback({ text: UNCONFIRMED_NOTE, error: false });
        }
        return true;
      },
      stream,
      model,
      account,
      localAnswers:
        answered.sessionId === sessionId ? answered.answers : undefined,
      working: isStream
        ? running && !status?.requests.length
        : card.state === "working",
      activity,
    },
  };
}
