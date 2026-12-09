import { memo } from "react";
import { Brain, CircleHelp } from "lucide-react";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { Markdown } from "@/components/markdown/Markdown";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  compactionLabel,
  thinkingLabel,
  turnFooter,
} from "@/modules/detail/domain/chat-view";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatToolRow } from "./ChatToolRow";

function Divider({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-(--space-sm) py-(--space-xs) text-xs text-muted-foreground">
      <Separator className="flex-1" />
      <span className="shrink-0">{text}</span>
      <Separator className="flex-1" />
    </div>
  );
}

function EventRow({
  event,
  running = false,
}: {
  event: ChatEvent;
  running?: boolean;
}) {
  switch (event.type) {
    case "user":
      return (
        <Card className="max-w-4/5 gap-0 self-end rounded-lg border-0 bg-muted px-(--space-md) py-(--space-sm) text-base wrap-anywhere whitespace-pre-wrap shadow-none">
          {event.text}
        </Card>
      );
    case "assistant":
      return (
        <div className="min-w-0 px-(--space-xs) text-base wrap-anywhere">
          <Markdown source={event.text} />
        </div>
      );
    case "thinking":
      return (
        <ChatDisclosure
          icon={<Brain className="size-3.5" />}
          label={thinkingLabel(event.durationMs)}
        >
          {event.text.trim() === "" ? undefined : (
            <div className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {event.text}
            </div>
          )}
        </ChatDisclosure>
      );
    case "tool":
      return <ChatToolRow event={event} running={running} />;
    case "error":
      return (
        <div className="rounded-md bg-danger-soft px-(--space-md) py-(--space-sm) text-sm wrap-anywhere whitespace-pre-wrap text-destructive-text">
          {event.text}
        </div>
      );
    case "notice":
      return (
        <div className="px-(--space-xs) text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {event.text}
        </div>
      );
    case "compaction":
      return <Divider text={compactionLabel(event.trigger, event.preTokens)} />;
    case "turn": {
      const footer = turnFooter(event.durationMs, event.costUsd);
      return footer === null ? null : <Divider text={footer} />;
    }
    case "unknown":
      return (
        <ChatDisclosure
          icon={<CircleHelp className="size-3.5" />}
          label={`Unrecognized transcript entry: ${event.entryType}`}
        />
      );
  }
}

export const ChatEventRow = memo(EventRow);
