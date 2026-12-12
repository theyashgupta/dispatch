import { useMemo, useState, type ReactNode } from "react";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import { withPendingSend } from "../../../shared/chat-groups.js";
import type { SessionTone } from "../../../shared/session-states.js";
import type {
  StreamAnswer,
  StreamRequest,
} from "../../../shared/stream-session.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import type { ComposerState } from "../../../shared/composer-state.js";
import type { TerminalAction } from "../../../shared/stream-chat.js";
import { ChatComposer } from "./ChatComposer";
import type { ComposerModel } from "./ComposerModelControl";
import { ChatRequestCard } from "./ChatRequestCard";
import { ChatMessageList } from "./ChatMessageList";
import { MoveToChatBar, type MoveToChatBarProps } from "./MoveToChatBar";
import { PanelAlert, PanelMutedNotice } from "./PanelNotice";

export interface SessionChatStream {
  requests: StreamRequest[];
  answering: string | null;
  answerError: { requestId: string; text: string } | null;
  onAnswer: (requestId: string, answer: StreamAnswer) => void;
  notice: string | null;
  noticeLabel?: string;
  stop: { pending: boolean; onStop: () => void } | null;
  hint: string | null;
  terminalAction: TerminalAction | null;
  terminalPending: boolean;
  terminalError: string | null;
  onTerminalAction: () => void;
}

interface SessionChatProps {
  sessionId?: string;
  load: "pending" | "error" | "success";
  found: boolean;
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  formatNote: string | null;
  status: { label: string; tone: SessionTone } | null;
  composer: ComposerState;
  sendPending: boolean;
  sendFeedback: { text: string; error: boolean } | null;
  onLoadOlder: () => void;
  onRetry: () => void;
  onSend: (
    text: string,
    attachments: SessionAttachmentUpload[],
  ) => Promise<boolean>;
  onOpenTerminal?: () => void;
  stream?: SessionChatStream | null;
  model?: ComposerModel | null;
  localAnswers?: Readonly<Record<string, StreamAnswer>>;
  working?: boolean;
  live: boolean;
  move?: MoveToChatBarProps | null;
  notice?: ReactNode;
  notes?: ReactNode;
  preset?: { text: string } | null;
  empty?: { title: string; description: string };
}

const TRANSCRIPT_EMPTY = {
  title: "No conversation yet",
  description: "Messages show here once Claude writes its transcript.",
};

export function SessionChat({
  sessionId,
  load,
  found,
  events: transcriptEvents,
  hasOlder,
  loadingOlder,
  formatNote,
  status,
  composer,
  sendPending,
  sendFeedback,
  onLoadOlder,
  onRetry,
  onSend,
  onOpenTerminal,
  stream = null,
  model = null,
  localAnswers,
  working = false,
  live,
  move = null,
  notice = null,
  notes = null,
  preset = null,
  empty = TRANSCRIPT_EMPTY,
}: SessionChatProps) {
  const [sent, setSent] = useState<{
    text: string;
    after: number;
    sessionId?: string;
  } | null>(null);
  const events = useMemo(
    () =>
      withPendingSend(
        transcriptEvents,
        sent?.sessionId === sessionId ? sent : null,
      ),
    [transcriptEvents, sent, sessionId],
  );
  const send = async (
    text: string,
    attachments: SessionAttachmentUpload[],
  ): Promise<boolean> => {
    const mine = {
      text,
      after: transcriptEvents.at(-1)?.seq ?? 0,
      sessionId,
    };
    if (text.trim() !== "") setSent(mine);
    try {
      return await onSend(text, attachments);
    } finally {
      setSent((current) => (current === mine ? null : current));
    }
  };
  return (
    <div className="@container/chat flex min-h-0 flex-auto flex-col">
      {formatNote !== null && (
        <div className="border-b border-border px-(--space-lg) py-(--space-xs) text-xs text-muted-foreground">
          {formatNote}
        </div>
      )}
      {load === "pending" ? (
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
      ) : (!found && events === transcriptEvents) || events.length === 0 ? (
        <Empty className="flex-auto">
          <EmptyHeader>
            <EmptyTitle className="text-base font-semibold">
              {empty.title}
            </EmptyTitle>
            <EmptyDescription>{empty.description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ChatMessageList
          key={sessionId}
          events={events}
          hasOlder={hasOlder}
          loadingOlder={loadingOlder}
          onLoadOlder={onLoadOlder}
          live={live}
          localAnswers={localAnswers}
          working={working}
        />
      )}
      <div className="mx-auto flex w-full max-w-184 flex-col gap-(--space-sm) px-(--space-lg) pt-(--space-sm) pb-(--space-md) @5xl/chat:max-w-6xl">
        {stream !== null && <StreamRequests stream={stream} />}
        {move !== null && <MoveToChatBar {...move} />}
        {notes}
        {notice}
        {notice == null && (
          <ChatComposer
            key={sessionId}
            state={composer}
            pending={sendPending}
            feedback={sendFeedback}
            onSend={send}
            onOpenTerminal={onOpenTerminal}
            status={status}
            stop={stream?.stop}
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
            preset={preset}
          />
        )}
      </div>
    </div>
  );
}

function StreamRequests({ stream }: { stream: SessionChatStream }) {
  return (
    <>
      {stream.notice !== null && (
        <PanelMutedNotice label={stream.noticeLabel ?? "Interrupted"}>
          {stream.notice}
        </PanelMutedNotice>
      )}
      {stream.requests.length > 0 && (
        <div className="scroll-stable-y flex max-h-96 flex-col gap-(--space-sm) overflow-y-auto">
          {stream.requests.map((request) => (
            <ChatRequestCard
              key={request.id}
              request={request}
              pending={stream.answering === request.id}
              error={
                stream.answerError?.requestId === request.id
                  ? stream.answerError.text
                  : null
              }
              onAnswer={(answer) => stream.onAnswer(request.id, answer)}
            />
          ))}
        </div>
      )}
    </>
  );
}
