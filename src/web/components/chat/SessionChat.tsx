import type { Delivery } from "../../../shared/chat-queue.js";
import { answerAllowed, requestPanel } from "../../../shared/chat-motion.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { sessionAgentLabel } from "../../../shared/server-version.js";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ChatAttachmentContext } from "./ChatAttachments";
import {
  attachmentDraft,
  type SessionAttachment,
  type SessionAttachmentUpload,
} from "../../../shared/session-attachments.js";
import type {
  ClearContext,
  CommandItem,
  ComposerCapabilities,
} from "../../../shared/chat-commands.js";
import { isPartialAnswer } from "../../../shared/chat-merge.js";
import { withPendingSend } from "../../../shared/chat-groups.js";
import type { SessionActivity } from "../../../shared/session-activity.js";
import type { SessionTone } from "../../../shared/session-states.js";
import {
  DEFAULT_AGENT_LABEL,
  type StreamAnswer,
} from "../../../shared/stream-session.js";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { restoreEdit } from "./composer-draft";
import type {
  RewindResult,
  ChatEvent,
} from "../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  SESSION_CHANGED_NOTE,
  type ComposerState,
} from "../../../shared/composer-state.js";
import {
  advance,
  EMPTY_DRAFT,
  otherRefusal,
  OTHER_FILES_REFUSAL,
  setOther,
  type QuestionDraft,
} from "../../../shared/question-steps.js";
import type { SessionChatStream } from "../../../shared/stream-chat.js";
import type { ComposerAccount } from "../../../shared/composer-account.js";
import type { ComposerModel } from "../../../shared/model-picker.js";
import type { SessionStatusBar } from "../../../shared/session-usage.js";
import { StatusBar } from "./StatusBar";
import { ChatSubagentStrip } from "./ChatSubagentStrip";
import { ChatComposer } from "./ChatComposer";
import { ClearContextDialog } from "./ClearContextDialog";
import { promptHistory } from "./composer-history";
import { stopKeyAction } from "./composer-stop";
import { ComposerAccountControl } from "./ComposerAccountControl";
import { ChatRequestCard } from "./ChatRequestCard";
import { ChatMessageList } from "./ChatMessageList";
import { MoveToChatBar, type MoveToChatBarProps } from "./MoveToChatBar";
import { PanelAlert, PanelMutedNotice } from "./PanelNotice";
import type { FileSearch } from "../../../shared/file-mentions.js";

interface SessionChatProps {
  rewind?: {
    disabled: boolean;
    pending: boolean;
    confirm: (
      messageId: string,
      requestId: string,
    ) => Promise<{ error: string } | (RewindResult & { error: null })>;
  };
  runtime?: "stream" | "tmux";
  capabilities?: ComposerCapabilities;
  searchFiles?: FileSearch;
  agentLabel?: string;
  statusBar?: SessionStatusBar;
  sessionId?: string;
  firstPreviews?: Record<string, string>;
  load: "pending" | "error" | "success";
  found: boolean;
  history?: boolean;
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  formatNote: string | null;
  status: { label: string; tone: SessionTone } | null;
  activityStatus?: SessionChatProps["status"];
  composer: ComposerState;
  sendPending: boolean;
  sendFeedback: { text: string; error: boolean } | null;
  onLoadOlder: () => void;
  onRetry: () => void;
  onDraftChange?: (present: boolean) => void;
  onSend: (
    text: string,
    attachments: SessionAttachmentUpload[],
    delivery?: Delivery,
  ) => Promise<boolean>;
  onOpenTerminal?: () => void;
  stream?: SessionChatStream | null;
  model?: ComposerModel | null;
  account?: ComposerAccount | null;
  localAnswers?: Readonly<Record<string, StreamAnswer>>;
  working?: boolean;
  requestOpen?: boolean;
  activity?: SessionActivity | null;
  live: boolean;
  move?: MoveToChatBarProps | null;
  notice?: ReactNode;
  notes?: ReactNode;
  draftKey?: string;
  preset?: { text: string; serverUnsent?: boolean } | null;
  restore?: { id: number; text: string } | null;
  stop?: { pending: boolean; onStop: () => void } | null;
  empty?: { title: string; description: string };
  escapeToLog?: boolean;
  commands?: readonly CommandItem[];
  clearConfirm?: ClearContext["confirm"];
}

/**
 * Confirm a rewind before restoring the selected message to the composer.
 * @remarks Adapted from T3 Code ChatOverlayHosts and useTimelineRewind.
 */
export function SessionChat({
  rewind,
  statusBar,
  sessionId,
  firstPreviews,
  load,
  found,
  history,
  events: transcriptEvents,
  hasOlder,
  loadingOlder,
  formatNote,
  status,
  activityStatus = status,
  composer,
  sendPending,
  sendFeedback,
  onLoadOlder,
  onRetry,
  onDraftChange,
  onSend,
  onOpenTerminal,
  stream = null,
  model = null,
  account = null,
  localAnswers,
  working = false,
  requestOpen,
  activity = null,
  live,
  move = null,
  notice = null,
  notes = null,
  draftKey,
  preset = null,
  restore = null,
  stop = null,
  agentLabel,
  empty = {
    title: "No conversation yet",
    description: `Messages show here once ${sessionAgentLabel(agentLabel, DEFAULT_AGENT_LABEL)} writes its transcript.`,
  },
  escapeToLog = false,
  commands,
  runtime,
  capabilities,
  searchFiles,
  clearConfirm = null,
}: SessionChatProps) {
  const [sent, setSent] = useState<{
    text: string;
    after: number;
    attachments: SessionAttachment[];
    previews: Record<string, string>;
    sessionId?: string;
  } | null>(null);
  const [choice, choose] = useState<{
    session: string;
    event: Extract<ChatEvent, { type: "user" }>;
    requestId: string;
    error?: string;
  } | null>(null);
  const [missing, setMissing] = useState<string>();
  const disabled = !!(
    working ||
    sendPending ||
    sent ||
    rewind?.disabled ||
    rewind?.pending
  );
  const edit =
    rewind && sessionId && runtime === "stream"
      ? {
          disabled,
          open: (event: Extract<ChatEvent, { type: "user" }>) =>
            choose({
              session: sessionId,
              event,
              requestId: crypto.randomUUID(),
            }),
        }
      : undefined;
  /**
   * Restore a draft only after the server accepts the cut.
   * @remarks Adapted from T3 Code rewindToMessage.
   */
  async function confirmEdit() {
    if (!choice || !rewind || disabled || choice.session !== sessionId) return;
    const { event, requestId, session } = choice;
    const result = await rewind.confirm(event.id, requestId);
    if (result.error !== null) {
      choose({ ...choice, error: result.error });
      return;
    }
    const files = result.files.map((file) => ({
      id: crypto.randomUUID(),
      kind: file.kind,
      name: file.name,
      size: file.size,
      bytes: Uint8Array.from(atob(file.data), (ch) => ch.charCodeAt(0)),
      url: null,
    }));
    restoreEdit(draftKey ?? session, event.text, files);
    setMissing(
      files.length < (event.attachments?.length ?? 0) ? session : undefined,
    );
    choose(null);
  }
  const events = useMemo(
    () =>
      withPendingSend(
        transcriptEvents,
        sent?.sessionId === sessionId ? sent : null,
      ),
    [transcriptEvents, sent, sessionId],
  );
  const prompts = useMemo(
    () => (sessionId ? promptHistory(transcriptEvents) : []),
    [sessionId, transcriptEvents],
  );
  const request = stream?.requests[0] ?? null;
  const readOnly = stream?.answerInTerminal?.readOnly === true;
  const asking = request?.kind === "question" && !readOnly ? request : null;
  const [kept, setKept] = useState<{
    id: string;
    draft: QuestionDraft;
    steps?: Partial<Record<number, { text: string; picks: readonly string[] }>>;
  }>({
    id: "",
    draft: EMPTY_DRAFT,
  });
  const draft = kept.id === request?.id ? kept.draft : EMPTY_DRAFT;
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [sentTo, setSentTo] = useState<string | null>(null);
  const failedId = stream?.answerError?.requestId;
  const held =
    request !== null && sentTo === request.id && failedId !== request.id;
  const answerOnce = (id: string, answer: StreamAnswer) => {
    if (!stream || !answerAllowed(id, stream.answering, sentTo, failedId))
      return;
    setSentTo(id);
    stream.onAnswer(id, answer);
  };
  const shown: SessionChatStream | null =
    stream === null
      ? null
      : {
          ...stream,
          answering: held ? request.id : stream.answering,
          onAnswer: answerOnce,
        };
  const inputBox = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const focusInput = () => inputBox.current?.querySelector("textarea")?.focus();
  const requestId = request?.id;
  const [seenId, setSeenId] = useState(requestId);
  const [replacingText, setReplacingText] = useState(false);
  if (requestId !== seenId) {
    setReplacingText(
      kept.id === seenId &&
        sentTo !== seenId &&
        !!kept.steps?.[kept.draft.step]?.text,
    );
    setSeenId(requestId);
    if (requestId === undefined) {
      setKept({ id: "", draft: EMPTY_DRAFT });
      setSentTo(null);
    }
    setRefused(null);
  }
  const lastRequestId = useRef(requestId);
  useEffect(() => {
    const closed =
      lastRequestId.current !== undefined && requestId === undefined;
    lastRequestId.current = requestId;
    if (closed && document.activeElement === document.body) {
      inputBox.current?.querySelector("textarea")?.focus();
    }
  }, [requestId]);
  const question = asking?.questions?.at(draft.step);
  const steps = kept.id === requestId ? kept.steps : undefined;
  const input = steps?.[draft.step]?.text ?? "";
  const keepDraft = (next: QuestionDraft, text?: string) => {
    if (!asking || !question) return;
    setRefused(null);
    const picks = next.picks[question.question] ?? [];
    const pickedSingle = !question.multiSelect && picks.length > 0;
    const updated = {
      ...steps,
      [draft.step]: { text: text ?? (pickedSingle ? "" : input), picks },
    };
    const target = asking.questions?.at(next.step);
    if (target && next.step !== draft.step) {
      const label = target.question;
      const saved = steps?.[next.step];
      next = {
        ...next,
        picks: { ...next.picks, [label]: saved?.picks ?? [] },
        others: { ...next.others, [label]: saved?.text.trim() ?? "" },
      };
    }
    setKept({ id: asking.id, draft: next, steps: updated });
  };
  const answer =
    asking === null || held || stream?.answering === asking.id
      ? null
      : {
          replacingText,
          value: input,
          onChange(text: string) {
            if (!question) return;
            keepDraft(setOther(draft, question, text), text);
          },
          onFiles() {
            setRefused({ id: asking.id, text: OTHER_FILES_REFUSAL });
          },
          onSubmit(text: string) {
            if (!question || shown?.answering === asking.id) return;
            const refusal = otherRefusal(text, 0);
            if (refusal !== null) {
              setRefused({ id: asking.id, text: refusal });
              return;
            }
            const next = advance(draft, asking.questions ?? []);
            keepDraft(next.draft);
            if (next.answer !== null) answerOnce(asking.id, next.answer);
          },
        };
  const questionListed =
    stream?.requests.some((item) => item.kind === "question") ?? false;
  const send = async (
    text: string,
    attachments: SessionAttachmentUpload[],
    delivery?: Delivery,
  ): Promise<boolean> => {
    if (questionListed) return false;
    if (
      !attachments.length &&
      (delivery || (composer.enabled && composer.onStored))
    )
      return onSend(text, attachments, delivery);
    setMissing(undefined);
    const { attachments: files, previews } = attachmentDraft(attachments);
    const mine = {
      text,
      attachments: files,
      previews,
      after:
        transcriptEvents.filter((event) => !isPartialAnswer(event)).at(-1)
          ?.seq ?? -1,
      sessionId,
    };
    if (text.trim() !== "" || files.length) setSent(mine);
    try {
      return await onSend(text, attachments, delivery);
    } finally {
      setSent((current) => (current === mine ? null : current));
    }
  };
  const stopSource = stop ?? stream?.stop ?? null;
  const lastStop = useRef(Number.NEGATIVE_INFINITY);
  const stopPending = stopSource?.pending === true;
  useEffect(() => {
    if (!stopPending && lastStop.current !== Number.NEGATIVE_INFINITY)
      lastStop.current = Date.now();
  }, [stopPending]);
  const stopTurn =
    stopSource === null
      ? null
      : {
          ...stopSource,
          onStop: () => {
            lastStop.current = Date.now();
            stopSource.onStop();
          },
        };
  const stopOnKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[role="dialog"],[role="menu"],[role="listbox"]'))
      return;
    const box = inputBox.current?.querySelector("textarea");
    const action = stopKeyAction(e.nativeEvent, {
      running:
        request?.kind !== "permission" &&
        stopTurn !== null &&
        !stopTurn.pending,
      msSinceStop: stopPending ? 0 : Date.now() - lastStop.current,
      hasSelection:
        (window.getSelection()?.toString() ?? "") !== "" ||
        (box != null && box.selectionStart !== box.selectionEnd),
      requestOpen: request !== null,
      menuOpen: box?.getAttribute("aria-expanded") === "true",
      fromTextarea: target === box,
    });
    if (action === "pass") return;
    e.preventDefault();
    e.stopPropagation();
    if (action === "stop") stopTurn?.onStop();
  };
  return (
    <div
      ref={root}
      onKeyDown={stopOnKey}
      className="@container/chat flex min-h-0 flex-auto flex-col"
    >
      {formatNote !== null && (
        <div className="border-b border-border px-(--space-lg) py-(--space-xs) text-xs text-muted-foreground">
          {formatNote}
        </div>
      )}
      {load === "pending" && !working ? (
        <div className="flex flex-auto items-center justify-center gap-(--space-sm) text-sm text-muted-foreground">
          <Spinner aria-hidden={true} />
          Loading conversation
        </div>
      ) : load === "error" ? (
        <div className="flex flex-col items-start gap-(--space-md) p-(--space-lg)">
          <PanelAlert icon>Couldn't load the conversation</PanelAlert>
          <Button variant="secondary" size="md" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : !working &&
        !events.some((e) => isPartialAnswer(e) && e.text.trim()) &&
        ((!found && events === transcriptEvents) || events.length === 0) ? (
        <Empty className="flex-auto">
          <EmptyHeader>
            <EmptyTitle className="text-base font-semibold">
              {empty.title}
            </EmptyTitle>
            <EmptyDescription>{empty.description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ChatAttachmentContext.Provider
          value={{
            sessionId,
            previews:
              sent && sent.sessionId === sessionId
                ? sent.previews
                : firstPreviews,
          }}
        >
          <ChatMessageList
            edit={edit}
            key={sessionId}
            history={history ?? !live}
            events={events}
            hasOlder={hasOlder}
            loadingOlder={loadingOlder}
            onLoadOlder={onLoadOlder}
            live={live}
            localAnswers={localAnswers}
            working={working}
            requestOpen={requestOpen ?? request !== null}
            activity={activity}
            status={activityStatus}
            focusable={escapeToLog}
          />
        </ChatAttachmentContext.Provider>
      )}
      <div
        data-request-open={request === null ? undefined : ""}
        onKeyDown={(e) => {
          if (
            request === null ||
            e.key !== "Escape" ||
            !e.currentTarget.contains(e.target as Node)
          ) {
            return;
          }
          e.preventDefault();
          const panel = e.currentTarget.querySelector<HTMLElement>(
            "[data-request-panel]",
          );
          if (panel?.contains(e.target as Node) === true) {
            leaveRequest(
              inputBox.current,
              escapeToLog && asking === null ? root.current : null,
            );
          } else panel?.focus();
        }}
        className="mx-auto flex min-h-0 w-full max-w-184 flex-col gap-(--space-sm) px-(--space-lg) pt-(--space-sm) pb-(--space-md) @5xl/chat:max-w-6xl"
      >
        <StreamRequests
          key={`requests:${sessionId}`}
          held={held}
          agentLabel={agentLabel}
          stream={shown}
          draft={draft}
          onDraft={keepDraft}
          onLeave={focusInput}
        />
        {move !== null && <MoveToChatBar {...move} />}
        {notes}
        {notice}
        {missing && missing === sessionId && (
          <PanelAlert>
            Some attachments could not be restored. Attach them again before
            sending.
          </PanelAlert>
        )}
        {sendFeedback?.error &&
          sendFeedback.text === SESSION_CHANGED_NOTE &&
          (notice != null || (!composer.enabled && asking === null)) && (
            <PanelAlert>{sendFeedback.text}</PanelAlert>
          )}
        {notice != null && (account !== null || model?.note != null) && (
          <div className="flex flex-col items-start gap-(--space-xs)">
            {account !== null && <ComposerAccountControl account={account} />}
            {[
              ...(model?.note != null ? [model.note] : []),
              ...(account?.notes ?? []),
            ].map((note, i) => (
              <div
                key={i}
                role={note.error ? "alert" : "status"}
                className={
                  note.error
                    ? "text-xs text-destructive-text"
                    : "text-xs text-muted-foreground"
                }
              >
                {note.text}
              </div>
            ))}
          </div>
        )}
        <ChatSubagentStrip
          key={`subagents:${sessionId}`}
          events={events}
          live={live}
        />
        {notice == null && (
          <div ref={inputBox} className="contents">
            <ChatComposer
              key={sessionId}
              prompts={prompts}
              state={asking === null ? composer : { enabled: true }}
              pending={
                answer === null &&
                (sendPending ||
                  (questionListed && (asking !== null || composer.enabled)))
              }
              feedback={
                asking !== null && refused?.id === asking.id
                  ? { text: refused.text, error: true }
                  : sendFeedback
              }
              placeholder={answer === null ? undefined : "Type your own answer"}
              onDraftChange={onDraftChange}
              answer={answer}
              agentLabel={agentLabel}
              onSend={send}
              onOpenTerminal={onOpenTerminal}
              status={status}
              stop={stopTurn}
              requestOpen={request !== null}
              hint={stream?.hint}
              terminal={
                stream?.terminalAction == null
                  ? null
                  : {
                      action: stream.terminalAction,
                      pending: stream.terminalPending,
                      onAction: stream.onTerminalAction,
                    }
              }
              terminalError={stream?.terminalError}
              model={model}
              account={account}
              draftKey={draftKey}
              preset={preset}
              commands={commands}
              runtime={runtime}
              capabilities={capabilities}
              searchFiles={searchFiles}
              restore={restore}
            />
          </div>
        )}
        {statusBar && <StatusBar view={statusBar} />}
      </div>
      {choice && choice.session === sessionId && rewind && (
        <ConfirmDialog
          label="Edit from here?"
          title="Edit from here?"
          description="This message and all later messages will leave the chat. This message will return to your draft. Your files will keep all changes."
          cancelLabel="Cancel"
          confirmLabel="Revert and keep changes"
          pending={rewind.pending}
          confirmDisabled={disabled}
          error={choice.error}
          onClose={() => choose(null)}
          onConfirm={() => void confirmEdit()}
        />
      )}
      <ClearContextDialog confirm={clearConfirm} />
    </div>
  );
}

function leaveRequest(
  inputBox: HTMLElement | null,
  chat: HTMLElement | null,
): void {
  const input = inputBox?.querySelector("textarea");
  if (input && !input.disabled) input.focus();
  else chat?.querySelector<HTMLElement>('[role="log"]')?.focus();
}

interface StreamRequestsProps {
  agentLabel?: string;
  held: boolean;
  stream: SessionChatStream | null;
  draft: QuestionDraft;
  onDraft: (draft: QuestionDraft) => void;
  onLeave: () => void;
}

function StreamRequests({
  agentLabel,
  held,
  stream: liveStream,
  draft: liveDraft,
  onDraft,
  onLeave,
}: StreamRequestsProps) {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const active = held ? undefined : liveStream?.requests.at(0);
  const [last, setLast] = useState<{
    stream: SessionChatStream;
    draft: QuestionDraft;
  } | null>(null);
  const current =
    active && liveStream ? { stream: liveStream, draft: liveDraft } : null;
  const { panel, inert } = requestPanel(last, current, reduced);
  if (
    current &&
    (last?.stream.requests[0] !== active || last?.draft !== liveDraft)
  )
    setLast(current);
  if (!panel && last) setLast(null);
  const stream = panel?.stream;
  const request = stream?.requests.at(0);
  return (
    <>
      {liveStream?.notice != null && (
        <PanelMutedNotice label={liveStream.noticeLabel ?? "Interrupted"}>
          {liveStream.notice}
        </PanelMutedNotice>
      )}
      {liveStream?.answerError != null &&
        liveStream.answerError.requestId !== request?.id && (
          <div role="alert" className="text-sm text-destructive-text">
            {liveStream.answerError.text}
          </div>
        )}
      {request && stream && panel && (
        <ChatRequestCard
          key={request.id}
          closing={inert}
          onClosed={() => setLast(null)}
          request={
            request.agent || !agentLabel
              ? request
              : { ...request, agent: agentLabel }
          }
          pending={stream.answering === request.id}
          error={
            stream.answerError?.requestId === request.id
              ? stream.answerError.text
              : null
          }
          onAnswer={(answer) => stream.onAnswer(request.id, answer)}
          draft={panel.draft}
          onDraft={onDraft}
          waiting={stream.requests.length - 1}
          onLeave={onLeave}
          readOnly={stream.answerInTerminal?.readOnly}
          onAnswerInTerminal={
            stream.answerInTerminal === null
              ? undefined
              : () => stream.answerInTerminal?.onOpen(request.id)
          }
        />
      )}
    </>
  );
}
