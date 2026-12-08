import { useEffect, useLayoutEffect, useRef } from "react";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ChatEventRow } from "./ChatEventRow";

const BOTTOM_SLACK_PX = 48;
const TOP_FETCH_PX = 64;

interface ChatMessageListProps {
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
}

export function ChatMessageList({
  events,
  hasOlder,
  loadingOlder,
  onLoadOlder,
}: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const firstId = events[0]?.id;

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    const previous = anchor.current;
    if (atBottom.current) {
      scroller.scrollTop = scroller.scrollHeight;
    } else if (previous != null && previous.id !== firstId) {
      const row = content.querySelector<HTMLElement>(
        `[data-event-id="${CSS.escape(previous.id)}"]`,
      );
      if (row != null) scroller.scrollTop += row.offsetTop - previous.top;
    }
    const first = content.querySelector<HTMLElement>("[data-event-id]");
    anchor.current =
      firstId === undefined || first == null
        ? null
        : { id: firstId, top: first.offsetTop };
  }, [events, firstId]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK_PX;
        if (el.scrollTop < TOP_FETCH_PX && hasOlder && !loadingOlder) {
          onLoadOlder();
        }
      }}
      className="scroll-stable-y min-h-0 flex-auto overflow-y-auto"
      aria-label="Session conversation"
      role="log"
    >
      <div
        ref={contentRef}
        className="relative mx-auto flex max-w-3xl flex-col gap-(--space-md) px-(--space-lg) py-(--space-md)"
      >
        {hasOlder && (
          <Button
            variant="ghost"
            size="sm"
            className="self-center text-muted-foreground"
            disabled={loadingOlder}
            onClick={onLoadOlder}
          >
            {loadingOlder && <Spinner aria-hidden={true} />}
            Load earlier
          </Button>
        )}
        {events.map((event) => (
          <div
            key={event.id}
            data-event-id={event.id}
            className="flex min-w-0 flex-col [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]"
          >
            <ChatEventRow event={event} />
          </div>
        ))}
      </div>
    </div>
  );
}
