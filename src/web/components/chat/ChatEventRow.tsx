import { ChatAttachments } from "./ChatAttachments";
import { MessageMeta } from "./MessageMeta";
import {
  REVEAL_INTERVAL_MS,
  revealLength,
} from "../../../shared/chat-motion.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { memo, useId, useState, useLayoutEffect, useRef } from "react";
import { Pencil, Brain, CircleHelp, Layers } from "lucide-react";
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

function UserBubble({
  text,
  attachments,
  id,
}: Extract<ChatEvent, { type: "user" }>) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const folds = foldsUserMessage(text);
  return (
    <Card className="max-w-full min-w-0 gap-0 rounded-2xl border-0 p-(--space-md) text-base shadow-none">
      {attachments?.length ? (
        <ChatAttachments files={attachments} eventId={id} />
      ) : null}
      <div
        id={bodyId}
        className={cn(
          "wrap-anywhere whitespace-pre-wrap",
          !!attachments?.length && !!text && "mt-(--space-sm)",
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

interface AssistantAnswerProps {
  text: string;
  streaming: boolean;
}

function AssistantAnswer({ text, streaming }: AssistantAnswerProps) {
  const [streamed, setStreamed] = useState(streaming);
  if (streaming && !streamed) setStreamed(true);
  return streamed ? (
    <StreamedAnswer text={text} streaming={streaming} />
  ) : (
    <Markdown source={text} />
  );
}

function StreamedAnswer({ text, streaming }: AssistantAnswerProps) {
  const showAll =
    useMediaQuery("(prefers-reduced-motion: reduce)") || !streaming;
  const [shown, setShown] = useState(() =>
    typeof window === "undefined" || showAll
      ? text.length
      : Math.max(1, revealLength(0, text.length, 0)),
  );
  const length = showAll ? text.length : revealLength(shown, text.length, 0);
  if (showAll && shown !== length) setShown(length);
  const clock = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (length >= text.length) {
      clock.current = null;
      return;
    }
    const start = clock.current ?? performance.now();
    clock.current = start;
    const timer = setTimeout(
      () => {
        const now = performance.now();
        clock.current = now;
        setShown(
          revealLength(
            length,
            text.length,
            Math.max(REVEAL_INTERVAL_MS, now - start),
          ),
        );
      },
      Math.max(0, start + REVEAL_INTERVAL_MS - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [length, text.length]);
  const visible = Math.floor(length);
  const end =
    visible < text.length && /[\uD800-\uDBFF]/.test(text.charAt(visible - 1))
      ? visible + 1
      : visible;
  return <Markdown source={text.slice(0, end)} streaming />;
}

export interface MessageEdit {
  disabled: boolean;
  open: (event: Extract<ChatEvent, { type: "user" }>) => void;
}

/**
 * Offer editing only for a sent message with a saved boundary.
 * @remarks Adapted from T3 Code TimelineUserMessageRow.
 */
function EventRow({
  edit,
  event,
  finalAnswer = false,
  running = false,
  localAnswer,
}: {
  edit?: MessageEdit;
  event: ChatEvent;
  finalAnswer?: boolean;
  running?: boolean;
  localAnswer?: StreamAnswer;
}) {
  switch (event.type) {
    case "user":
      return (
        <div className="group/message flex max-w-4/5 min-w-0 flex-col items-end self-end">
          <UserBubble {...event} />
          <div className="flex max-w-full flex-wrap items-center justify-end gap-1">
            {edit && event.editable && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Edit from here"
                title="Edit from here"
                className="text-muted-foreground"
                disabled={edit.disabled}
                onClick={() => edit.open(event)}
              >
                <Pencil aria-hidden="true" />
              </Button>
            )}
            <MessageMeta user text={event.text} at={event.at} />
          </div>
        </div>
      );
    case "assistant":
      return (
        <div
          className={cn(
            "group/message min-w-0 px-(--space-xs) pt-0.5 text-base wrap-anywhere",
            !finalAnswer && "pb-0.5",
          )}
        >
          <AssistantAnswer
            text={event.text}
            streaming={!!event.partial && !event.ended}
          />
          {finalAnswer && (
            <MessageMeta user={false} text={event.text} at={event.at} />
          )}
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
