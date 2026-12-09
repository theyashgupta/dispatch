import { useState } from "react";
import { RotateCw, X } from "lucide-react";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import type { PrTone } from "@/modules/pull-requests/domain/pr-detail-state";
import { PrStatusDot } from "./PrTerminalToggle";

interface PrReviewSessionPanelProps {
  tmuxSession: string;
  status: string;
  tone: PrTone;
  number: number;
  live: boolean;
  terminalSrc: string | null;
  terminalError: string | null;
  stopping: boolean;
  onStop: () => void;
  onReconnect: () => void;
  onClose: () => void;
}

export function PrReviewSessionPanel({
  tmuxSession,
  status,
  tone,
  number,
  live,
  terminalSrc,
  terminalError,
  stopping,
  onStop,
  onReconnect,
  onClose,
}: PrReviewSessionPanelProps) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none items-center gap-2 border-b border-border py-2 pr-2 pl-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2 text-sm">
            <span className="font-medium text-foreground">Terminal</span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              {tmuxSession}
            </span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PrStatusDot tone={tone} />
            {status}
          </span>
        </div>
        {live && (
          <LoadingButton
            variant="secondary"
            size="sm"
            loading={stopping}
            onClick={onStop}
          >
            Stop session
          </LoadingButton>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close the terminal"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {live && failed ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 bg-background p-4 text-sm text-muted-foreground">
          The terminal is not connected.
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() => {
              setFailed(false);
              onReconnect();
            }}
          >
            <RotateCw aria-hidden="true" />
            Reconnect
          </Button>
        </div>
      ) : live && terminalSrc !== null ? (
        <iframe
          src={terminalSrc}
          onLoad={(event) => {
            const doc = event.currentTarget.contentDocument;
            if (doc && doc.contentType !== "text/html") setFailed(true);
          }}
          title={`Live terminal for ${tmuxSession}`}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          className="block min-h-0 w-full flex-1 border-0 bg-background"
        />
      ) : (
        <div className="min-h-0 flex-1 bg-background p-4 text-sm text-muted-foreground">
          {!live
            ? "The session stopped. Run again to start a new one."
            : (terminalError ?? "Connecting to terminal…")}
        </div>
      )}
      <div className="flex-none border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {`The real tmux session, as on a card. Type in it. Stops by itself when #${number} merges or closes.`}
      </div>
    </div>
  );
}
