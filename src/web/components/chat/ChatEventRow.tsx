import { memo, useId, useState } from "react";
import { Brain, CircleHelp, Layers } from "lucide-react";
import type { StreamAnswer } from "../../../shared/stream-session.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { Markdown } from "@/components/markdown/Markdown";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  compactionLabel,
  foldedUserText,
  foldsUserMessage,
  thinkingLabel,
  turnFooter,
} from "../../../shared/chat-view.js";
import { resolvedCard } from "../../../shared/chat-resolved.js";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatResolvedCard } from "./ChatResolvedCard";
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

function UserBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const folds = foldsUserMessage(text);
  return (
    <Card className="max-w-4/5 gap-0 self-end rounded-2xl border-0 bg-muted p-(--space-md) text-base shadow-none">
      <div
        id={bodyId}
        className={cn(
          "wrap-anywhere whitespace-pre-wrap",
          folds && !expanded && "line-clamp-6",
        )}
      >
        {folds && !expanded ? foldedUserText(text) : text}
      </div>
      {folds && (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-controls={bodyId}
          className="-me-(--space-xs) mt-(--space-xs) self-end"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Show less" : "Show more"}
        </Button>
      )}
    </Card>
  );
}

function EventRow({
  event,
  running = false,
  localAnswer,
}: {
  event: ChatEvent;
  running?: boolean;
  localAnswer?: StreamAnswer;
}) {
  switch (event.type) {
    case "user":
      return <UserBubble text={event.text} />;
    case "assistant":
      return (
        <div className="min-w-0 px-(--space-xs) py-0.5 text-base wrap-anywhere">
          <Markdown source={event.text} />
        </div>
      );
    case "thinking":
      return (
        <ChatDisclosure
          icon={<Brain className="size-4" />}
          label={thinkingLabel(event.durationMs)}
        >
          {event.text.trim() === "" ? undefined : (
            <div className="text-base wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {event.text}
            </div>
          )}
        </ChatDisclosure>
      );
    case "tool": {
      const card = resolvedCard(event, localAnswer);
      return card === null ? (
        <ChatToolRow event={event} running={running} />
      ) : (
        <ChatResolvedCard card={card} event={event} running={running} />
      );
    }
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
    case "context_cleared":
      return <Divider text="Context cleared" />;
    case "compaction": {
      const label = compactionLabel(event.preTokens);
      return event.summary === undefined || event.summary.trim() === "" ? (
        <Divider text={label} />
      ) : (
        <ChatDisclosure icon={<Layers className="size-4" />} label={label}>
          <div className="text-base wrap-anywhere whitespace-pre-wrap text-muted-foreground">
            {event.summary}
          </div>
        </ChatDisclosure>
      );
    }
    case "turn": {
      const footer = turnFooter(event.durationMs, event.costUsd);
      return footer === null ? null : <Divider text={footer} />;
    }
    case "unknown":
      return (
        <ChatDisclosure
          icon={<CircleHelp className="size-4" />}
          label={`Unrecognized transcript entry: ${event.entryType}`}
        />
      );
  }
}

export const ChatEventRow = memo(EventRow);
