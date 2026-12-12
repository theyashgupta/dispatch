import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDown } from "lucide-react";
import type { StreamAnswer } from "../../../shared/stream-session.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  groupChatEvents,
  hideNoReplyTurns,
  type ChatItem,
} from "../../../shared/chat-groups.js";
import { newMessageCount, newestTopSeq } from "../../../shared/chat-scroll.js";
import { workingSince } from "../../../shared/chat-view.js";
import { subagentSummary } from "../../../shared/subagents.js";
import { ChatSubagents, ChatTimer } from "./ChatSubagentRow";
import { ChatItemRow } from "./ChatWorkGroup";

const BOTTOM_SLACK_PX = 48;
const TOP_FETCH_PX = 64;

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK_PX;
}

function offsetInView(scroller: HTMLElement, row: HTMLElement): number {
  return row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

function rowOf(content: HTMLElement, id: string): HTMLElement | null {
  return content.querySelector<HTMLElement>(
    `[data-event-ids~="${CSS.escape(id)}"]`,
  );
}

function itemGap(item: ChatItem): string {
  return item.kind === "event" && item.event.type === "user"
    ? "pb-(--space-lg)"
    : "pb-(--space-sm)";
}

function WorkingRow({
  since,
  summary,
}: {
  since: string | null | undefined;
  summary: string | null;
}) {
  const start = since == null ? Number.NaN : Date.parse(since);
  return (
    <div className="flex min-h-6 items-center gap-1.5 px-0.5 pt-(--space-xs) pb-(--space-sm) text-base text-muted-foreground motion-safe:animate-fade-in">
      <span className="flex size-6 shrink-0 items-center justify-center">
        <Spinner className="size-3.5" />
      </span>
      {since !== undefined && (
        <span className="shrink-0">
          {Number.isNaN(start) ? "Working" : "Working for"}
        </span>
      )}
      {!Number.isNaN(start) && (
        <ChatTimer live elapsed={(now) => now - start} />
      )}
      {summary !== null && (
        <span className="min-w-0 truncate">
          {since === undefined ? summary : `· ${summary}`}
        </span>
      )}
    </div>
  );
}

interface ChatMessageListProps {
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  live: boolean;
  localAnswers?: Readonly<Record<string, StreamAnswer>>;
  working?: boolean;
  focusable?: boolean;
}

export function ChatMessageList({
  events: allEvents,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  live,
  localAnswers,
  working = false,
  focusable = false,
}: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const jumping = useRef(false);
  const lastTop = useRef(0);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const events = useMemo(() => hideNoReplyTurns(allEvents), [allEvents]);
  const items = useMemo(() => groupChatEvents(events, live), [events, live]);
  const firstId = items[0]?.id;
  const summary = useMemo(
    () => subagentSummary(events, live)?.label ?? null,
    [events, live],
  );
  const [awaySeq, setAwaySeq] = useState<number | null>(null);
  const newCount = awaySeq === null ? 0 : newMessageCount(events, awaySeq);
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
        : rowOf(content, previous.id);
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
        : { id: firstId, top: offsetInView(scroller, first) };
  }, [items, firstId]);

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

  const jumpToLatest = () => {
    const scroller = scrollRef.current;
    if (scroller == null) return;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    jumping.current = true;
    atBottom.current = true;
    setAwaySeq(null);
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const bottom = isAtBottom(el);
          if (el.scrollTop < lastTop.current) jumping.current = false;
          lastTop.current = el.scrollTop;
          atBottom.current = bottom || jumping.current;
          if (bottom) {
            jumping.current = false;
            if (awaySeq !== null) setAwaySeq(null);
          } else if (awaySeq === null && !jumping.current) {
            setAwaySeq(newestTopSeq(events) ?? -1);
          }
          const row =
            anchor.current == null || contentRef.current == null
              ? null
              : rowOf(contentRef.current, anchor.current.id);
          if (anchor.current != null && row != null) {
            anchor.current.top = offsetInView(el, row);
          }
          if (el.scrollTop < TOP_FETCH_PX && hasOlder && !loadingOlder) {
            onLoadOlder();
          }
        }}
        onScrollEnd={(e) => {
          if (!jumping.current) return;
          const el = e.currentTarget;
          jumping.current = false;
          atBottom.current = true;
          if (!isAtBottom(el)) el.scrollTop = el.scrollHeight;
        }}
        className="scroll-stable-y min-h-0 flex-auto overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        aria-label="Session conversation"
        role="log"
        tabIndex={focusable ? -1 : undefined}
      >
        <div
          ref={contentRef}
          className="chat-reading relative mx-auto flex w-full max-w-184 flex-col px-(--space-lg) py-(--space-md) @5xl/chat:max-w-6xl"
        >
          {hasOlder && (
            <Button
              variant="ghost"
              size="sm"
              className="mb-(--space-sm) self-center text-muted-foreground"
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
              className={cn(
                "-mx-(--space-sm) flex min-w-0 flex-col px-(--space-sm) [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]",
                itemGap(item),
              )}
            >
              {item.kind === "subagents" ? (
                <ChatSubagents
                  item={item}
                  live={live}
                  openIds={openIds}
                  onOpenChange={toggleGroup}
                  localAnswers={localAnswers}
                />
              ) : (
                <ChatItemRow
                  item={item}
                  openIds={openIds}
                  onOpenChange={toggleGroup}
                  localAnswers={localAnswers}
                />
              )}
            </div>
          ))}
          {(working || summary !== null) && (
            <WorkingRow
              since={working ? workingSince(events) : undefined}
              summary={summary}
            />
          )}
        </div>
      </div>
      {awaySeq !== null && (
        <div className="pointer-events-none absolute inset-x-0 bottom-(--space-md) flex justify-center motion-safe:animate-fade-in">
          <Button
            variant="secondary"
            size="sm"
            className="pointer-events-auto rounded-full shadow-(--shadow-float)"
            onClick={jumpToLatest}
          >
            <ArrowDown aria-hidden="true" />
            Jump to latest
            {newCount > 0 && (
              <span className="text-muted-foreground">{`· ${String(newCount)} new`}</span>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
