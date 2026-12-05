import { useState } from "react";
import { RotateCw } from "lucide-react";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

interface PrReviewSessionPanelProps {
  tmuxSession: string;
  status: string;
  number: number;
  live: boolean;
  terminalSrc: string | null;
  terminalError: string | null;
  stopping: boolean;
  onStop: () => void;
  onReconnect: () => void;
}

export function PrReviewSessionPanel({
  tmuxSession,
  status,
  number,
  live,
  terminalSrc,
  terminalError,
  stopping,
  onStop,
  onReconnect,
}: PrReviewSessionPanelProps) {
  const [failed, setFailed] = useState(false);
  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex items-center justify-between gap-2 border-b border-border py-2 pr-2 pl-4">
        <span className="flex min-w-0 flex-col text-sm">
          <span>
            Terminal{" "}
            <span className="font-mono text-xs text-muted-foreground">
              {tmuxSession}
            </span>
          </span>
          <span className="text-xs text-muted-foreground">{status}</span>
        </span>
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
      </div>
      {live && failed ? (
        <div className="flex flex-col gap-3 bg-background p-4 text-sm text-muted-foreground">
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
          className="h-120 w-full border-0 bg-background"
        />
      ) : (
        <div className="p-4 text-sm text-muted-foreground">
          {!live
            ? "The session stopped. Run again to start a new one."
            : (terminalError ?? "Connecting to terminal…")}
        </div>
      )}
      <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {`The real tmux session, as on a card. Type in it. Stops by itself when #${number} merges or closes.`}
      </div>
    </Card>
  );
}
