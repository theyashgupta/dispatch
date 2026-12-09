import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { groupChatEvents } from "@/modules/detail/domain/chat-groups";
import { ChatEventRow } from "./ChatEventRow";
import { ChatWorkGroup } from "./ChatWorkGroup";

const BOTTOM_SLACK_PX = 48;
const TOP_FETCH_PX = 64;

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK_PX;
}

function offsetInView(scroller: HTMLElement, row: HTMLElement): number {
  return row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

interface ChatMessageListProps {
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  live: boolean;
}

export function ChatMessageList({
  events,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  live,
}: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const anchor = useRef<{ id: string; el: HTMLElement; top: number } | null>(
    null,
  );
  const firstId = events[0]?.id;
  const items = useMemo(() => groupChatEvents(events, live), [events, live]);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const toggleGroup = useCallback((ids: string[], open: boolean) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (open) next.add(id);
        if (open) atBottom.current = false;
        else next.delete(id);
      }
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    const previous = anchor.current;
    const row =
      previous == null || previous.id === firstId
        ? null
        : content.querySelector<HTMLElement>(
            `[data-event-ids~="${CSS.escape(previous.id)}"]`,
          );
    if (previous != null && row != null) {
      scroller.scrollTop += offsetInView(scroller, row) - previous.top;
      atBottom.current = isAtBottom(scroller);
    } else if (atBottom.current) {
      scroller.scrollTop = scroller.scrollHeight;
    }
    const first = content.querySelector<HTMLElement>("[data-event-ids]");
    anchor.current =
      firstId === undefined || first == null
        ? null
        : { id: firstId, el: first, top: offsetInView(scroller, first) };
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
        atBottom.current = isAtBottom(el);
        if (anchor.current != null) {
          anchor.current.top = offsetInView(el, anchor.current.el);
        }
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
        className="relative mx-auto flex w-full max-w-3xl flex-col gap-(--space-md) px-(--space-lg) py-(--space-md) @5xl/chat:max-w-5xl"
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
        {items.map((item) => (
          <div
            key={item.id}
            data-event-id={item.id}
            data-event-ids={item.ids.join(" ")}
            className="flex min-w-0 flex-col [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]"
          >
            {item.kind === "group" ? (
              <ChatWorkGroup
                group={item}
                open={item.ids.some((id) => openIds.has(id))}
                onOpenChange={toggleGroup}
              />
            ) : (
              <ChatEventRow event={item.event} running={item.running} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
