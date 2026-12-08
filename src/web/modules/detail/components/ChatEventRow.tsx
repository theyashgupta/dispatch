import { memo } from "react";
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

function EventRow({ event }: { event: ChatEvent }) {
  switch (event.type) {
    case "user":
      return (
        <Card className="max-w-5/6 gap-0 self-end bg-muted px-(--space-lg) py-(--space-sm) text-base wrap-anywhere whitespace-pre-wrap shadow-none">
          {event.text}
        </Card>
      );
    case "assistant":
      return (
        <div className="min-w-0 text-base wrap-anywhere">
          <Markdown source={event.text} />
        </div>
      );
    case "thinking":
      return (
        <ChatDisclosure label={thinkingLabel(event.durationMs)}>
          {event.text.trim() === "" ? undefined : (
            <div className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {event.text}
            </div>
          )}
        </ChatDisclosure>
      );
    case "tool":
      return <ChatToolRow event={event} />;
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
      return (
        <div className="flex items-center gap-(--space-sm) text-xs text-muted-foreground">
          <Separator className="flex-1" />
          <span>{compactionLabel(event.trigger, event.preTokens)}</span>
          <Separator className="flex-1" />
        </div>
      );
    case "turn": {
      const footer = turnFooter(event.durationMs, event.costUsd);
      return footer === null ? null : (
        <div className="px-(--space-xs) text-xs text-muted-foreground">
          {footer}
        </div>
      );
    }
    case "unknown":
      return (
        <ChatDisclosure
          label={`Unrecognized transcript entry: ${event.entryType}`}
        />
      );
  }
}

export const ChatEventRow = memo(EventRow);
