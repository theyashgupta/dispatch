import type { ReactNode } from "react";
import { X } from "lucide-react";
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
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none items-center gap-2 border-b border-border py-2 pr-2 pl-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">
            Review chat
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PrStatusDot tone={tone} />
            <span className="min-w-0 truncate" title={status}>
              {status}
            </span>
          </span>
        </div>
        {live && clear !== null && (
          <Button
            variant="ghost"
            size="sm"
            disabled={clear.disabledReason !== null}
            title={clear.disabledReason ?? undefined}
            onClick={clear.onRequest}
          >
            Clear context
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
