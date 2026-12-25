import { handoffNotice } from "../domain/chat-state.js";
import { Button } from "@/components/ui/button";
import { PanelMutedNotice } from "@/components/chat/PanelNotice";

interface ChatHandoffProps {
  from: string;
  to: string;
  pending: boolean;
  limited: boolean;
  ready: boolean;
  disabledReason?: string;
  onPick: () => void;
}

export function ChatHandoff({
  from,
  to,
  pending,
  limited,
  ready,
  disabledReason,
  onPick,
}: ChatHandoffProps) {
  const notice = handoffNotice(pending, limited, ready);
  if (notice === "pending")
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-center gap-x-(--space-sm) text-xs wrap-anywhere text-muted-foreground"
      >
        <span className="font-medium">Context handoff pending</span>
        <span>
          {from} → {to}
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={!!disabledReason}
          onClick={onPick}
        >
          Stay on {from}
        </Button>
        {disabledReason && <span>{disabledReason}</span>}
      </div>
    );
  if (!notice) return null;
  return (
    <PanelMutedNotice label={`${from} reached its usage limit`}>
      <Button
        size="sm"
        variant="secondary"
        disabled={!!disabledReason}
        onClick={onPick}
      >{`Continue on ${to}`}</Button>
      {disabledReason && <span className="block">{disabledReason}</span>}
    </PanelMutedNotice>
  );
}
