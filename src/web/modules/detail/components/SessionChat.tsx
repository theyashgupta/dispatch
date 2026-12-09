import type { SessionTone } from "../../../../shared/session-states.js";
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
import { ChatComposer } from "./ChatComposer";
import { ChatMessageList } from "./ChatMessageList";
import { PanelAlert } from "./PanelNotice";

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
        {status !== null && (
          <div className="px-(--space-lg) pt-(--space-sm)">
            <SessionLamp
              label={status.label}
              tone={status.tone}
              pulse={status.tone === "neutral"}
            />
          </div>
        )}
        <ChatComposer
          state={composer}
          pending={sendPending}
          feedback={sendFeedback}
          onSend={onSend}
          onOpenTerminal={onOpenTerminal}
        />
      </div>
    </div>
  );
}
