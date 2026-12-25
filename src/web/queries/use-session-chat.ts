import { useQueryClient } from "@tanstack/react-query";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import {
  boardSnapshotKeys,
  newestBoardSnapshot,
} from "./board-snapshot-queries.js";
import type { Delivery } from "../../shared/chat-queue.js";
import { toast } from "sonner";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  MODEL_COMMANDS,
  clientCommandAction,
} from "../../shared/chat-command-actions.js";
import { resolveCommand } from "../../shared/chat-commands.js";
import {
  emptySessionUsage,
  statusBarView,
  usageWindows,
  type SessionMetersInput,
  type SessionStatusBar,
} from "../../shared/session-usage.js";
import { canShowTurn, observeChat } from "../../shared/chat-activity.js";
import { chatEvents } from "../../shared/chat-merge.js";
import { chatStatus, formatNotice } from "../../shared/chat-view.js";
import {
  accountResultNote,
  composerAccountView,
  markPickSeen,
  pickAfterSend,
  shownAccountNote,
  type AccountPickNote,
  type ComposerAccount,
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
  providerLabel,
  sessionPicker,
  type SessionPicker,
  type ComposerModel,
} from "../../shared/model-picker.js";
import {
  MOVE_FAILED_NOTE,
  type MoveSessionAccountResult,
} from "../../shared/session-account-view.js";
import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import {
  openQuestion,
  isTerminalPermission,
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
  terminalAsks,
  terminalQuestion,
  type SessionChatStream,
} from "../../shared/stream-chat.js";
import {
  isStreamCard,
  type StreamAnswer,
  type StreamStatus,
} from "../../shared/stream-session.js";
import type { Card } from "../../shared/types.js";
import { useAccountsQuery } from "./accounts-queries.js";
import type { useChatQueue } from "./chat-queue-queries.js";
import { useChatCommands } from "./chat-commands-queries.js";
import { useClearContext } from "./use-clear-context.js";
import {
  streamStatusQueryOptions,
  useRefreshSessionModel,
  useRefreshStreamStatus,
  useClearUnsentAfterSend,
  useSessionModelMutation,
  useSessionModelQuery,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamReleaseMutation,
  useStreamStatusQuery,
} from "./stream-queries.js";
import { terminalTurn } from "./terminal-turn.js";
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
  | "sessionSummaries"
  | "activeSessionId"
> &
  Partial<Pick<Card, "column" | "boardKey">>;

const TERMINAL_START_GRACE_MS = 3_000;
const ATTACHED_COMMAND_NOTE = "Send the command without attachments";

interface SessionChatInput {
  picker?: SessionPicker;
  queue?: ReturnType<typeof useChatQueue>;
  meters: SessionMetersInput;
  composerHidden?: boolean;
  owner: ChatOwner;
  sessionId: string | undefined;
  cardOf: (turn: StreamStatus["turn"] | undefined) => ChatCard;
  shown: boolean;
  isLive: (status: StreamStatus | undefined) => boolean;
  starting?: boolean;
  closed?: ComposerState | null;
  showStoredModelNote?: boolean;
  sendFailureText?: (failure: SendFailure, agentLabel?: string) => string;
  onRestore: (sessionId: string, text: string) => void;
  onAnswered?: () => void;
  onSent?: (result: SendInputResult) => void;
  onOpenTerminal?: () => void;
  account: {
    id: string | undefined;
    pendingId: string | undefined;
    hidden?: boolean;
    moving: boolean;
    move: (accountId: string) => Promise<MoveSessionAccountResult>;
  };
}

/**
 * The interrupt response can arrive before the agent stops or never arrive at all.
 *
 * @remarks Adapted from T3 Code ComposerPrimaryActions and useForceStopThread (MIT).
 */
function useStopPhase(key: string | null) {
  const [phase, setPhase] = useState<{ key: string; timedOut: boolean } | null>(
    null,
  );
  const pending = useRef<typeof phase>(null);
  if (phase && phase.key !== key) setPhase(null);
  useEffect(() => {
    if (!phase || phase.timedOut) return;
    const timer = setTimeout(() => {
      if (pending.current !== phase) return;
      pending.current = null;
      setPhase({ ...phase, timedOut: true });
    }, 10_000);
    return () => {
      clearTimeout(timer);
      if (pending.current === phase) pending.current = null;
    };
  }, [phase]);
  return {
    pending: phase?.key === key && !phase.timedOut,
    timedOut: phase?.key === key && phase.timedOut,
    begin: () => {
      if (key === null || pending.current?.key === key) return null;
      const attempt = { key, timedOut: false };
      pending.current = attempt;
      setPhase(attempt);
      return attempt;
    },
    fail: (attempt: NonNullable<typeof phase>) => {
      if (pending.current !== attempt) return false;
      pending.current = null;
      setPhase(phase?.timedOut ? phase : null);
      return true;
    },
  };
}

/**
 * Compose the state and handlers of one session chat.
 *
 * @remarks `owner` must keep its identity across renders, or the transcript stream reopens.
 */
export function useSessionChat({
  picker,
  queue,
  onRestore,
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
  onOpenTerminal,
  account: accountInput,
  meters,
  composerHidden = false,
}: SessionChatInput) {
  const client = useQueryClient();
  const poll = useStreamStatusQuery(cardOf(undefined), shown, owner);
  const status = poll.data;
  const fallbackAgentLabel = picker ? providerLabel(picker.id) : undefined;
  const agentLabel = status?.agentLabel ?? fallbackAgentLabel;
  const card = cardOf(status?.turn);
  const isStream = isStreamCard(card);
  const asks = terminalAsks(card);
  const streamRunning = isStream && status?.turn === "running";
  const inTerminal = card.tmuxSession != null;
  const selected = shown && sessionId === card.activeSessionId;
  const active = selected && canShowTurn(card, status?.alive);
  const [submission, setSubmission] = useState<{
    sessionId: string | undefined;
    state: ChatCard["state"];
    endedAt: string | undefined;
    accepted: boolean;
  } | null>(null);
  useEffect(() => {
    if (!submission?.accepted) return;
    const timer = setTimeout(() => {
      setSubmission((current) => (current === submission ? null : current));
    }, TERMINAL_START_GRACE_MS);
    return () => clearTimeout(timer);
  }, [submission]);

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

  const {
    commands: availableCommands,
    capabilities,
    searchFiles,
  } = useChatCommands(owner, shown, sessionId);
  const commands = picker?.id === "codex" ? MODEL_COMMANDS : availableCommands;
  const send = useSendInputMutation();
  const clear = useClearContext({
    fallbackAgentLabel,
    owner,
    cardOf,
    shown,
    ...(sessionId === undefined ? {} : { sessionId }),
  });
  const refreshStream = useRefreshStreamStatus();
  const clearUnsent = useClearUnsentAfterSend();
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const answer = useStreamAnswerMutation();
  const interrupt = useStreamInterruptMutation();
  const release = useStreamReleaseMutation();
  const [failure, setFailure] = useState<{
    sessionId: string | undefined;
    error: NonNullable<SessionChatStream["answerError"]>;
  } | null>(null);
  const answerError =
    failure !== null && failure.sessionId === sessionId ? failure.error : null;
  const setAnswerError = (error: SessionChatStream["answerError"]) =>
    setFailure(error === null ? null : { sessionId, error });
  const [answered, setAnswered] = useState<{
    sessionId: string | undefined;
    answers: Record<string, StreamAnswer>;
    deniedId?: string;
  }>({ sessionId, answers: {} });

  const openId = asks ? (openQuestion(events)?.id ?? null) : null;
  const pollStamp = asks ? poll.dataUpdatedAt + poll.errorUpdatedAt : 0;
  const cardPrompt =
    typeof owner === "string" && card.state === "permission_prompt";
  const prompt = cardPrompt
    ? status?.requests.find((r) => r.kind === "permission")
    : undefined;
  const eventId = events.at(-1)?.id;
  const denied =
    answered.sessionId === sessionId &&
    eventId !== undefined &&
    answered.deniedId === eventId;
  const terminal = terminalTurn(card, events, denied);
  const marker = terminal.permissionMarker;
  const turnRunning = active && (isStream ? streamRunning : terminal.running);
  const observation = {
    sessionId,
    streamRunning,
    eventId,
    cardPrompt,
    marker,
    promptId: prompt?.id,
    inPane: prompt && isTerminalPermission(prompt),
  };
  const [asked, setAsked] = useState(() => ({
    openId,
    pollStamp,
    chat: observeChat(undefined, observation),
  }));
  const observed = observeChat(asked.chat, observation);
  if (asked.openId !== openId || observed !== asked.chat)
    setAsked({
      openId,
      pollStamp: asked.openId === openId ? asked.pollStamp : pollStamp,
      chat: observed,
    });
  const refused = answer.isError || answer.data?.ok === false;
  const question = !asks
    ? null
    : terminalQuestion({
        events,
        requests: status?.requests,
        polled: asked.openId === openId && asked.pollStamp !== pollStamp,
        answeredId: refused ? null : (answer.variables?.requestId ?? null),
      });
  const terminalRequests =
    question === null || question.mode === "checking"
      ? null
      : question.requests;
  const baseComposer =
    closed ??
    composerState(
      card,
      terminalRequests === null ? status : { requests: terminalRequests },
      question?.mode ?? null,
    );

  const composer =
    baseComposer.enabled && isStream && (status?.canSteer || agentLabel)
      ? {
          ...baseComposer,
          canSteer: status?.canSteer === true && streamRunning,
          agentLabel,
        }
      : baseComposer;
  const modelState = useSessionModelQuery(
    { ...card, claudeAccountId: accountInput.id },
    shown,
    owner,
  ).data;
  const refreshModel = useRefreshSessionModel();
  const chooseModel = useSessionModelMutation();
  const [modelNote, setModelNote] = useState<{
    sessionId: string | undefined;
    note: ComposerModel["note"];
  }>({ sessionId, note: null });

  const accounts = useAccountsQuery().data?.accounts;
  const [accountPick, setAccountPick] = useState<AccountPickNote | null>(null);

  const openInTerminal = (requestId: string) => {
    if (question?.mode !== "held") {
      onOpenTerminal?.();
      return;
    }
    setAnswerError(null);
    void release.mutateAsync({ cardId: owner, requestId }).then((result) => {
      if (result.ok || result.status === 404) onOpenTerminal?.();
      else setAnswerError({ requestId, text: streamActionFailureCopy(result) });
    });
  };

  const canStop = isStream
    ? turnRunning && !inTerminal
    : question === null
      ? turnRunning
      : shown &&
        sessionId === card.activeSessionId &&
        terminalRequests?.[0]?.kind === "permission";
  const terminalSession = (card.sessions ?? card.sessionSummaries)?.find(
    (s) => s.id === sessionId,
  );
  const runId = isStream
    ? status?.runId
    : (terminalSession?.turnStartedAt ?? terminalSession?.stateSince);
  const phase = useStopPhase(
    canStop ? JSON.stringify([card.id, sessionId, runId]) : null,
  );
  const stopFailure = `Could not stop ${agentLabel || "the agent"}. Try again.`;
  const sameRunAfterRefresh = async () => {
    if (isStream) {
      const options = streamStatusQueryOptions(owner, sessionId ?? "");
      await client.cancelQueries({ queryKey: options.queryKey, exact: true });
      const fresh = await client.fetchQuery({
        ...options,
        retry: false,
        networkMode: "always",
      });
      return fresh.turn === "running" && fresh.runId === runId;
    }
    const board = card.boardKey ?? DEFAULT_BOARD_KEY;
    await client.invalidateQueries({
      queryKey: boardSnapshotKeys.board(board),
    });
    const snapshot = newestBoardSnapshot(client, board);
    const fresh = snapshot
      ? snapshot.cards.find((item) => item.id === card.id)
      : card;
    if (!fresh) return false;
    const session = (fresh.sessions ?? fresh.sessionSummaries)?.find(
      (item) => item.id === sessionId,
    );
    return (
      fresh.activeSessionId === sessionId &&
      !!fresh.tmuxSession &&
      (session?.turnStartedAt ?? session?.stateSince) === runId &&
      (terminalTurn(fresh, events, denied).running ||
        fresh.state === "permission_prompt")
    );
  };
  const requestStop = async (forceRunId?: string) => {
    const attempt = phase.begin();
    if (!attempt) return;
    const fail = (message = stopFailure) => {
      if (phase.fail(attempt)) toast.error(message);
    };
    try {
      const result = await interrupt.mutateAsync({
        cardId: owner,
        sessionId,
        ...(forceRunId
          ? { runId: forceRunId }
          : queue
            ? { holdId: crypto.randomUUID() }
            : {}),
      });
      if (queue) void queue.refresh(result.ok ? result : undefined);
      const text = result.ok ? result.restoreText : null;
      if (!result.ok) {
        fail(
          result.error === "session-changed"
            ? streamActionFailureCopy(result)
            : stopFailure,
        );
        return;
      }
      if (!result.stopped) {
        if (await sameRunAfterRefresh()) fail();
        return;
      }
      if (queue || forceRunId) return;
      if (text === null) return;
      if (sessionId !== undefined) onRestore(sessionId, text);
    } catch {
      fail();
    }
  };
  const stopControl = canStop
    ? {
        pending: phase.pending,
        onForceStop:
          phase.timedOut && runId && sessionId
            ? () => requestStop(runId)
            : undefined,
        onStop: () => requestStop(),
      }
    : null;

  const requests =
    terminalRequests ??
    (isStream && !inTerminal ? (status?.requests ?? []) : []);
  const stream: SessionChatStream | null =
    !isStream && terminalRequests === null && answerError === null
      ? null
      : {
          requests,
          answering: answer.isPending
            ? answer.variables.requestId
            : release.isPending
              ? release.variables.requestId
              : null,
          answerError,
          answerInTerminal:
            terminalRequests === null
              ? null
              : {
                  readOnly: question?.mode === "terminal",
                  onOpen: openInTerminal,
                },
          onAnswer: (requestId, choice) => {
            setAnswerError(null);
            const toolUseId = status?.requests.find(
              (r) => r.id === requestId,
            )?.toolUseId;
            void answer
              .mutateAsync({
                cardId: owner,
                sessionId,
                requestId,
                answer: choice,
              })
              .then((result) => {
                onAnswered?.();
                if (!result.ok) {
                  setAnswerError({
                    requestId,
                    text: streamActionFailureCopy(result),
                  });
                  return;
                }
                if (toolUseId === undefined && choice.choice !== "deny") return;
                setAnswered((prev) => ({
                  sessionId,
                  deniedId:
                    choice.choice === "deny"
                      ? (toolUseId ?? eventId)
                      : undefined,
                  answers: {
                    ...(prev.sessionId === sessionId ? prev.answers : {}),
                    ...(toolUseId === undefined ? {} : { [toolUseId]: choice }),
                  },
                }));
              });
          },
          notice: streamNotice(card, status, fallbackAgentLabel),
          stop: stopControl,
          hint: queue ? null : queuedHint(status?.queued ?? 0),
          terminalAction: null,
          terminalPending: false,
          terminalError: null,
          onTerminalAction: () => {},
        };

  const control = modelState
    ? sessionPicker(modelState, picker, status?.provider)
    : null;
  const storedNote = showStoredModelNote ? modelState?.note : undefined;
  const model: ComposerModel | null =
    modelState === undefined || !control
      ? null
      : {
          agentLabel,
          providers: control.providers,
          selection: control.selection,
          disabledReason: modelDisabledReason({
            composer,
            turnRunning: streamRunning,
            busy: modelState.busy,
            agentLabel,
          }),
          pending: chooseModel.isPending,
          note:
            (modelNote.sessionId === sessionId ? modelNote.note : null) ??
            (storedNote === undefined
              ? null
              : { text: storedNote, error: false }),
          onOpen: () => {
            picker?.onOpen();
            void refreshModel(owner);
          },
          onPick: (pick) => {
            const choice = control.choice(pick);
            if (choice === null) return;
            setModelNote({ sessionId, note: null });
            void chooseModel
              .mutateAsync({ cardId: owner, sessionId, choice })
              .then((result) => {
                if (result.ok) control.onApplied?.(pick);
                setModelNote({
                  sessionId,
                  note: result.ok
                    ? {
                        text: modelResultCopy(result.result, agentLabel),
                        error: false,
                      }
                    : {
                        text: modelFailureCopy(result, agentLabel),
                        error: true,
                      },
                });
              });
          },
        };

  const now = new Date();
  const accountView = composerAccountView({
    accounts,
    sessionId,
    accountId: accountInput.id,
    pendingId: accountInput.pendingId,
    now,
  });
  const accountNote = shownAccountNote(accountPick, {
    sessionId,
    accountId: accountView.selectedId,
  });
  const seenPick = markPickSeen(accountPick, {
    sessionId,
    accountId: accountView.selectedId,
  });
  if (seenPick !== accountPick) setAccountPick(seenPick);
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
            ...(accountNote === null ? [] : [accountNote]),
          ],
          onPick: (id) => {
            const name =
              accountView.options.find((o) => o.id === id)?.name ?? "";
            setAccountPick(null);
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
                setAccountPick({
                  sessionId,
                  fromId: accountView.selectedId,
                  targetId: id,
                  note: accountResultNote(result, name, card),
                });
              });
          },
        };

  const onSend = async (
    text: string,
    attachments: SessionAttachmentUpload[],
    delivery?: Delivery,
  ): Promise<boolean> => {
    if (!composer.enabled) return false;
    const retry = queue?.retry.current;
    if (retry && !retry.files) return false;
    delivery = retry?.delivery ?? delivery;
    text = retry?.text ?? text;
    attachments = retry?.files ?? attachments;
    setAnswerError(null);
    const command = resolveCommand(text, commands);
    if (
      command.kind === "run" &&
      command.item.run === "client" &&
      (command.item.name === "model" || command.item.name === "effort")
    ) {
      if (attachments.length > 0) {
        setFeedback({ text: ATTACHED_COMMAND_NOTE, error: true });
        return false;
      }
      const action = clientCommandAction(
        command.item.name,
        command.args,
        model,
      );
      if (action.kind === "pick") {
        setFeedback(null);
        model?.onPick(action.pick);
        return true;
      }
      setFeedback({ text: action.text, error: action.kind === "error" });
      return false;
    }
    if (
      command.kind === "run" &&
      command.item.name === "clear" &&
      attachments.length === 0
    ) {
      if (command.args.trim() !== "") {
        setFeedback({ text: "/clear takes no arguments", error: true });
        return false;
      }
      if (clear.disabledReason !== null) {
        setFeedback({ text: clear.disabledReason, error: true });
        return false;
      }
      if (clear.pending) return false;
      setFeedback(null);
      clear.onRequest();
      return true;
    }
    setFeedback(null);
    const attempt = {
      sessionId,
      state: card.state,
      endedAt: terminal.endedAt,
      accepted: false,
    };
    if (!queue && !turnRunning) setSubmission(attempt);
    const id =
      queue?.begin(text, attachments, delivery) ??
      (delivery ? crypto.randomUUID() : undefined);
    const input = {
      cardId: owner,
      sessionId,
      text,
      attachments,
      ...(delivery ? { delivery } : {}),
      ...(id ? { id } : {}),
    };
    const result = await send.mutateAsync(input);
    queue?.refuse(!result.ok && result.status >= 400 && result.status < 500);
    if (queue && id && (result.ok || result.status === 409)) {
      await queue.refresh(
        !result.ok && result.error === "still-storing" ? undefined : result,
        result.ok ? undefined : sendFailureText(result, agentLabel),
      );
    }
    if (queue && id) {
      const code = result.ok ? result.result : result.error;
      const httpStatus = result.ok ? 200 : result.status;
      const final =
        [400, 404, 413].includes(httpStatus) || code === "steer-refused";
      const answer = httpStatus >= 500 ? null : final ? "refused" : code;
      const stored = queue.settle(id, answer, result.ok);
      if (!stored && !final) return false;
      if (stored && code === "waiting" && delivery !== "steer")
        queue.remember(id, text, attachments);
    }
    let read: Promise<void> | null = null;
    if (!queue && result.ok && isStream && sessionId !== undefined) {
      const cleared = clearUnsent(owner, sessionId);
      if (typeof owner === "string") await cleared;
      else read = cleared;
    }
    const refresh = isStream ? (read ?? refreshStream(owner)) : null;
    const finish = () =>
      setSubmission((current) => (current === attempt ? null : current));
    if (!result.ok || result.result === "queued") finish();
    else if (refresh !== null) void refresh.then(finish, finish);
    else
      setSubmission((current) =>
        current === attempt ? { ...attempt, accepted: true } : current,
      );
    void refreshModel(owner);
    onSent?.(result);
    if (!result.ok) {
      setFeedback({
        text:
          result.error === "update-installing"
            ? (result.message ??
              "Dispatch is installing an update. Send again in a minute.")
            : sendFailureText(result, agentLabel),
        error: true,
      });
      return false;
    }
    setAccountPick((pick) => pickAfterSend(pick, card));
    if (result.result === "unconfirmed") {
      setFeedback({ text: UNCONFIRMED_NOTE, error: false });
    }
    if (read) await read;
    return true;
  };

  const load: "pending" | "error" | "success" = starting
    ? "pending"
    : sessionId === undefined || transcript.data !== undefined
      ? "success"
      : transcript.isError
        ? "error"
        : "pending";

  const current =
    accountInput.hidden && picker
      ? undefined
      : accounts?.find((a) => a.id === accountView.selectedId);
  const source = newest?.usage ?? emptySessionUsage();
  const usage =
    load === "pending" || sessionId === undefined
      ? null
      : {
          ...source,
          contextMax: status?.contextMax ?? source.contextMax,
          costUsd: meters.costUsd ?? source.costUsd,
          windows: usageWindows(current),
          model: source.model ?? meters.model ?? modelState?.model ?? null,
          effort: meters.effort ?? modelState?.effort ?? source.effort,
          branch: source.branch ?? meters.branch ?? null,
          folder: source.folder ?? meters.folder ?? null,
          permissionMode: meters.permissionMode ?? source.permissionMode,
        };
  const statusBar: SessionStatusBar = {
    ...statusBarView({
      usage,
      live: sessionId !== undefined,
      hasModelControl: model !== null && !composerHidden,
      panePercent: meters.panePercent,
      budget: meters.budget,
      now: now.getTime(),
    }),
    tokens: usage?.tokens ?? null,
    startedAt:
      shown && usage?.startedAt ? Date.parse(usage.startedAt) : undefined,
  };
  const requestOpen =
    question !== null ||
    requests.length > 0 ||
    prompt !== undefined ||
    (isStream && !!status?.requests.length);
  const accepted =
    observed.promptId !== undefined &&
    answer.variables?.requestId === observed.promptId &&
    answer.data?.ok === true;
  const paneClosed =
    observed.inPane === true && status !== undefined && poll.isSuccess;
  const resolved =
    cardPrompt &&
    !requestOpen &&
    marker === undefined &&
    (accepted || observed.marker !== undefined || paneClosed);
  const afterAnswer =
    active && !isStream && resolved && terminal.endedAt === undefined;
  const transcriptWork =
    active && terminal.transcript && eventId !== observed.closedId;
  const sessionStatus = chatStatus(card, agentLabel);
  const submitting =
    submission !== null &&
    selected &&
    !requestOpen &&
    !turnRunning &&
    submission.sessionId === sessionId &&
    (isStream ||
      terminal.endedAt === undefined ||
      terminal.endedAt === submission.endedAt) &&
    (isStream ||
      card.state === "released" ||
      (submission.state === "released" && card.state === "idle") ||
      card.state === "working" ||
      submission.state === card.state);
  if (submission !== null && !submitting) setSubmission(null);
  const beforePoll =
    active && isStream && poll.isPending && card.state === "working";

  return {
    card,
    status,
    questionOpen: question !== null,
    chat: {
      statusBar,
      draftKey: sessionId,
      sessionId,
      load,
      found: newest?.found ?? false,
      events,
      history: transcript.data?.liveDelta !== true,
      hasOlder: transcript.hasNextPage,
      loadingOlder: transcript.isFetchingNextPage,
      formatNote: newest === undefined ? null : formatNotice(newest.format),
      status: sessionStatus,
      activityStatus:
        submitting ||
        resolved ||
        (!cardPrompt && requestOpen && sessionStatus?.tone === "attention")
          ? null
          : sessionStatus,
      composer:
        queue && composer.enabled
          ? { ...composer, ...queue.delivery, onStored: queue.stored }
          : composer,
      sendPending: send.isPending,
      sendFeedback: feedback,
      clearConfirm: clear.confirm,
      onLoadOlder: () => {
        void transcript.fetchNextPage({ cancelRefetch: false });
      },
      onRetry: () => {
        void transcript.refetch();
      },
      onSend,
      commands,
      capabilities,
      searchFiles,
      runtime: isStream ? ("stream" as const) : ("tmux" as const),
      stream,
      stop: stopControl,
      model,
      account,
      localAnswers:
        answered.sessionId === sessionId ? answered.answers : undefined,
      requestOpen,
      working:
        (submitting ||
          turnRunning ||
          beforePoll ||
          afterAnswer ||
          transcriptWork) &&
        !requestOpen &&
        (!cardPrompt || resolved),
      activity,
    },
  };
}
