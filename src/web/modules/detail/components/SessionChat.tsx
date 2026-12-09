import { MessageSquare, SquareTerminal } from "lucide-react";
import type { SessionTone } from "../../../../shared/session-states.js";
import type {
  StreamAnswer,
  StreamRequest,
} from "../../../../shared/stream-session.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import type { ComposerState } from "@/modules/detail/domain/composer-state";
import type { TerminalAction } from "@/modules/detail/domain/stream-chat";
import { ChatComposer } from "./ChatComposer";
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
  stop: { pending: boolean; onStop: () => void } | null;
  hint: string | null;
  terminalAction: TerminalAction | null;
  terminalPending: boolean;
  terminalError: string | null;
  onTerminalAction: () => void;
}

interface SessionChatProps {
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
  onSend: (text: string) => Promise<boolean>;
  onOpenTerminal: () => void;
  stream?: SessionChatStream | null;
  move?: MoveToChatBarProps | null;
}

export function SessionChat({
  load,
  found,
  events,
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
  move = null,
}: SessionChatProps) {
  return (
    <div className="flex min-h-0 flex-auto flex-col">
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
      ) : !found || events.length === 0 ? (
        <Empty className="flex-auto">
          <EmptyHeader>
            <EmptyTitle className="text-base font-semibold">
              No conversation yet
            </EmptyTitle>
            <EmptyDescription>
              Messages show here once Claude writes its transcript.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ChatMessageList
          events={events}
          hasOlder={hasOlder}
          loadingOlder={loadingOlder}
          onLoadOlder={onLoadOlder}
        />
      )}
      <div className="border-t border-border">
        {stream === null ? (
          status !== null && (
            <div className="px-(--space-lg) pt-(--space-sm)">
              <SessionLamp
                label={status.label}
                tone={status.tone}
                pulse={status.tone === "neutral"}
              />
            </div>
          )
        ) : (
          <StreamFooter stream={stream} status={status} />
        )}
        {move !== null && <MoveToChatBar {...move} />}
        <ChatComposer
          state={composer}
          pending={sendPending}
          feedback={sendFeedback}
          onSend={onSend}
          onOpenTerminal={onOpenTerminal}
          stop={stream?.stop}
          hint={stream?.hint}
        />
      </div>
    </div>
  );
}

function StreamFooter({
  stream,
  status,
}: {
  stream: SessionChatStream;
  status: { label: string; tone: SessionTone } | null;
}) {
  return (
    <>
      {stream.notice !== null && (
        <div className="px-(--space-lg) pt-(--space-sm)">
          <PanelMutedNotice label="Interrupted">
            {stream.notice}
          </PanelMutedNotice>
        </div>
      )}
      {stream.requests.length > 0 && (
        <div className="scroll-stable-y flex max-h-96 flex-col gap-(--space-sm) overflow-y-auto px-(--space-lg) pt-(--space-sm)">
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
      {(status !== null || stream.terminalAction !== null) && (
        <div className="flex flex-wrap items-center justify-between gap-(--space-sm) px-(--space-lg) pt-(--space-sm)">
          {status !== null ? (
            <SessionLamp
              label={status.label}
              tone={status.tone}
              pulse={status.tone === "neutral"}
            />
          ) : (
            <span />
          )}
          {stream.terminalAction !== null && (
            <Button
              variant="ghost"
              size="sm"
              disabled={stream.terminalPending}
              onClick={stream.onTerminalAction}
            >
              {stream.terminalPending ? (
                <Spinner aria-hidden={true} />
              ) : stream.terminalAction === "continue" ? (
                <SquareTerminal aria-hidden="true" />
              ) : (
                <MessageSquare aria-hidden="true" />
              )}
              {stream.terminalAction === "continue"
                ? "Continue in terminal"
                : "Back to chat"}
            </Button>
          )}
        </div>
      )}
      {stream.terminalError !== null && (
        <div
          role="alert"
          className="px-(--space-lg) pt-(--space-sm) text-sm text-destructive-text"
        >
          {stream.terminalError}
        </div>
      )}
    </>
  );
}
