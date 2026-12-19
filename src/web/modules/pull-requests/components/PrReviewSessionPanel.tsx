import type { ReactNode } from "react";
import { Eraser, X } from "lucide-react";
import { ClearContextDialog } from "@/components/chat/ClearContextDialog";
import type { ClearContext } from "../../../../shared/chat-commands.js";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import type { PrTone } from "@/modules/pull-requests/domain/pr-detail-state";
import { PrStatusDot } from "./PrChatToggle";

interface PrReviewSessionPanelProps {
  status: string;
  tone: PrTone;
  live: boolean;
  stopping: boolean;
  onStop: () => void;
  onClose: () => void;
  clear?: ClearContext | null;
  children: ReactNode;
}

export function PrReviewSessionPanel({
  status,
  tone,
  live,
  stopping,
  onStop,
  onClose,
  clear = null,
  children,
}: PrReviewSessionPanelProps) {
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="@container flex flex-none items-center gap-2 border-b border-border py-2 pr-2 pl-4 md:@max-sm:gap-1 md:@max-sm:pl-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 md:@max-sm:flex-row md:@max-sm:items-center md:@max-sm:gap-2">
          <span className="shrink-0 text-sm font-medium text-foreground md:@max-sm:text-xs">
            Review chat
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <PrStatusDot tone={tone} />
            <span className="min-w-0 truncate" title={status}>
              {status}
            </span>
          </span>
        </div>
        {live && clear !== null && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="@md:w-auto @md:gap-1.5 @md:px-2.5"
            aria-label="Clear context"
            disabled={clear.disabledReason !== null}
            title={clear.disabledReason ?? "Clear context"}
            onClick={clear.onRequest}
          >
            <Eraser aria-hidden="true" />
            <span className="hidden @md:inline">Clear context</span>
          </Button>
        )}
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
          aria-label="Close the chat"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {children}
      <ClearContextDialog confirm={clear?.confirm ?? null} />
    </div>
  );
}
