import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PrTone } from "@/modules/pull-requests/domain/pr-detail-state";

const DOT_TONE: Record<PrTone, string> = {
  accent: "bg-(--accent)",
  warning: "bg-(--status-stale)",
  success: "bg-(--status-ok)",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground",
};

export function PrStatusDot({ tone }: { tone: PrTone }) {
  return (
    <span
      aria-hidden="true"
      data-tone={tone}
      className={cn("size-2 shrink-0 rounded-full", DOT_TONE[tone])}
    />
  );
}

interface PrChatToggleProps {
  label: string;
  tone: PrTone;
  open: boolean;
  compact?: boolean;
  onToggle: () => void;
}

export function PrChatToggle({
  label,
  tone,
  open,
  compact = false,
  onToggle,
}: PrChatToggleProps) {
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-expanded={open}
      aria-label={`Chat, ${label}`}
      onClick={onToggle}
    >
      <MessageSquare aria-hidden="true" />
      {!compact && "Chat"}
      <PrStatusDot tone={tone} />
      {!compact && <span className="text-muted-foreground">{label}</span>}
    </Button>
  );
}
