import { handoffNotice } from "../domain/chat-state.js";
import { Button } from "@/components/ui/button";
import { PanelMutedNotice } from "@/components/chat/PanelNotice";

interface ChatHandoffProps {
  from: string;
  to: string;
  pending: boolean;
  limited: boolean;
  ready: boolean;
  disabled: boolean;
  onPick: () => void;
}

export function ChatHandoff({
  from,
  to,
  pending,
  limited,
  ready,
  disabled,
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
        <Button size="sm" variant="ghost" disabled={disabled} onClick={onPick}>
          Stay on {from}
        </Button>
      </div>
    );
  if (!notice) return null;
  return (
    <PanelMutedNotice label={`${from} reached its usage limit`}>
      <Button
        size="sm"
        variant="secondary"
        disabled={disabled}
        onClick={onPick}
      >{`Continue on ${to}`}</Button>
    </PanelMutedNotice>
  );
}
