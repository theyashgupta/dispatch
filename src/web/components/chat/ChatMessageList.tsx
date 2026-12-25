import { finalAnswerIds } from "../../../shared/chat-answers.js";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDown, ChevronRight } from "lucide-react";
import type { StreamAnswer } from "../../../shared/stream-session.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { SessionActivity } from "../../../shared/session-activity.js";
import type { SessionTone } from "../../../shared/session-states.js";
import {
  deriveTurnFolds,
  groupChatEvents,
  openGroupIds,
  hideNoReplyTurns,
  type ChatItem,
} from "../../../shared/chat-groups.js";
import {
  newMessageCount,
  newestTopSeq,
  scrollTopAfterResize,
} from "../../../shared/chat-scroll.js";
import {
  rowMotion,
  interruptsFollow,
  wheelPixels,
  type FollowInput,
  followBehavior,
  followState,
} from "../../../shared/chat-motion.js";
import { subagentSummary } from "../../../shared/subagents.js";
import { ChatAttachmentContext } from "./ChatAttachments";
import { ChatPictureDialog } from "./ChatPictureDialog";
import { chatPictures, type GalleryItem } from "./picture-gallery";
import { ActivityRow } from "./ActivityRow";
import { ChatSubagents } from "./ChatSubagentRow";
import { ChatItemRow } from "./ChatWorkGroup";
import { MarkdownArrival } from "@/components/markdown/Markdown";
import { TurnChanges } from "./ChatDiff";

const scrollPositions = new Map<
  string,
  { top: number | null; choices: ReadonlyMap<string, boolean> }
>();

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

interface ChatMessageListProps {
  sessionId?: string;
  history: boolean;
  events: ChatEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  live: boolean;
  localAnswers?: Readonly<Record<string, StreamAnswer>>;
  working?: boolean;
  requestOpen?: boolean;
  activity?: SessionActivity | null;
  status?: { label: string; tone: SessionTone } | null;
  focusable?: boolean;
}

/**
 * Each tab remembers the reader's place and the turns they expanded.
 *
 * @remarks Adapted from T3 Code apps/web/src/components/chat/MessagesTimeline.tsx (MIT).
 */
export function ChatMessageList({
  sessionId,
  history,
  events: allEvents,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  live,
  localAnswers,
  working = false,
  requestOpen = false,
  activity = null,
  status = null,
  focusable = false,
}: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [saved] = useState(() =>
    sessionId ? scrollPositions.get(sessionId) : undefined,
  );
  const restoreTop = useRef(saved?.top);
  const atBottom = useRef(saved?.top == null);
  const jumping = useRef(false);
  const smoothTarget = useRef<number | null>(null);
  const target = useRef(0);
  const lastTop = useRef(0);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const events = useMemo(() => hideNoReplyTurns(allEvents), [allEvents]);
  const sources = useContext(ChatAttachmentContext);
  const [picture, setPicture] = useState<{
    initial: GalleryItem;
    opener: HTMLButtonElement;
  } | null>(null);
  const active = working || requestOpen;
  const answers = useMemo(
    () => finalAnswerIds(events, active),
    [events, active],
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(
    () => saved?.choices ?? new Map(),
  );
  const folds = useMemo(
    () => deriveTurnFolds(allEvents, active, live),
    [allEvents, active, live],
  );
  const items = useMemo(() => {
    const hidden = new Set<string>();
    for (const [id, fold] of folds) {
      if (!choices.get(id)) for (const key of fold.hidden) hidden.add(key);
      if (fold.footer) hidden.add(fold.footer);
    }
    return groupChatEvents(
      events.filter((event) => !hidden.has(event.id)),
      active,
      live,
      true,
    );
  }, [events, active, live, folds, choices]);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [batch, setBatch] = useState(() =>
    rowMotion(null, events, history, reduced),
  );
  if (
    batch.items !== events ||
    (reduced && (batch.active.length || batch.appended.length))
  ) {
    const next = rowMotion(batch, events, history, reduced);
    const mounted = new Set(items.map((item) => item.id));
    setBatch({
      ...next,
      active: next.active.filter((id) => mounted.has(id)),
      appended: next.appended.filter((id) => mounted.has(id)),
    });
  }
  const { arrival } = batch;
  const firstId = items[0]?.id;
  const summary = useMemo(
    () => subagentSummary(events, live)?.label ?? null,
    [events, live],
  );
  const [awaySeq, setAwaySeq] = useState<number | null>(() =>
    saved?.top == null ? null : (newestTopSeq(events) ?? -1),
  );
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!sessionId || !el || !firstId) return;
    return () => {
      scrollPositions.set(sessionId, {
        top: atBottom.current ? null : el.scrollTop,
        choices,
      });
    };
  }, [sessionId, choices, firstId]);
  const newCount = awaySeq === null ? 0 : newMessageCount(events, awaySeq);
  const openIds = useMemo(
    () => openGroupIds(items, active, choices, live),
    [items, active, choices, live],
  );
  const toggleGroup = useCallback((ids: string[], open: boolean) => {
    if (open) atBottom.current = false;
    setChoices((previous) => {
      const next = new Map(previous);
      for (const id of ids) next.set(id, open);
      return next;
    });
  }, []);

  const follow = useCallback(
    (el: HTMLElement, smooth: boolean) => {
      const behavior = followBehavior(atBottom.current, smooth, reduced);
      if (behavior === null) return;
      target.current = el.scrollHeight - el.clientHeight;
      lastTop.current = el.scrollTop;
      jumping.current =
        behavior === "smooth" && target.current - el.scrollTop > 1;
      smoothTarget.current = jumping.current ? target.current : null;
      el.scrollTo({ top: target.current, behavior });
    },
    [reduced],
  );
  const interrupt = useCallback(
    (input: FollowInput, wheel?: WheelEvent) => {
      const el = scrollRef.current;
      if (!el || !interruptsFollow(smoothTarget.current !== null, input))
        return;
      el.scrollTo({ top: el.scrollTop, behavior: "instant" });
      jumping.current = false;
      smoothTarget.current = null;
      atBottom.current = false;
      if (wheel?.cancelable && !wheel.ctrlKey) {
        const { deltaMode, deltaY } = wheel;
        if (deltaY !== 0) {
          wheel.preventDefault();
          el.scrollBy({
            top: wheelPixels(deltaY, deltaMode, el.clientHeight),
            behavior: "instant",
          });
        }
      }
      lastTop.current = el.scrollTop;
      atBottom.current = isAtBottom(el);
      setAwaySeq(atBottom.current ? null : (newestTopSeq(events) ?? -1));
    },
    [events],
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => interrupt({ type: "wheel" }, event);
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => el.removeEventListener("wheel", onWheel, true);
  }, [interrupt]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    if (firstId !== undefined && restoreTop.current != null) {
      scroller.scrollTop = restoreTop.current;
      restoreTop.current = null;
      lastTop.current = scroller.scrollTop;
      atBottom.current = isAtBottom(scroller);
    }
    const previous = anchor.current;
    const row =
      previous == null || previous.id === firstId
        ? null
        : rowOf(content, previous.id);
    if (previous != null && row != null) {
      scroller.scrollTop += offsetInView(scroller, row) - previous.top;
      atBottom.current = isAtBottom(scroller);
    } else {
      follow(scroller, arrival);
    }
    const first = content.querySelector<HTMLElement>("[data-event-ids]");
    anchor.current =
      firstId === undefined || first == null
        ? null
        : { id: firstId, top: offsetInView(scroller, first) };
  }, [items, firstId, arrival, follow]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    const observer = new ResizeObserver(() => {
      const next = scrollTopAfterResize(
        atBottom.current,
        scroller.scrollTop,
        scroller.scrollHeight - scroller.clientHeight,
      );
      if (next !== target.current) follow(scroller, false);
    });
    observer.observe(content);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [follow]);

  const jumpToLatest = () => {
    const scroller = scrollRef.current;
    if (scroller == null) return;
    atBottom.current = true;
    setAwaySeq(null);
    follow(scroller, true);
  };

  const list = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onTouchStartCapture={() => interrupt({ type: "touchstart" })}
        onPointerDownCapture={(e) => {
          const el = e.currentTarget;
          if (e.target !== el || smoothTarget.current === null) return;
          interrupt({
            type: "pointerdown",
            x: e.clientX - el.getBoundingClientRect().left - el.clientLeft,
            width: el.clientWidth,
          });
        }}
        onKeyDownCapture={(e) => interrupt({ type: "keydown", key: e.key })}
        onScroll={(e) => {
          const el = e.currentTarget;
          const interrupted = el.scrollTop < lastTop.current;
          if (
            interrupted ||
            (smoothTarget.current !== null &&
              el.scrollTop >= smoothTarget.current - 1)
          )
            smoothTarget.current = null;
          lastTop.current = el.scrollTop;
          const bottom = isAtBottom(el);
          const state = followState(bottom, jumping.current, interrupted);
          jumping.current = state.following;
          atBottom.current = state.pinned;
          if (bottom) {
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
          if (
            !jumping.current &&
            el.scrollTop < TOP_FETCH_PX &&
            hasOlder &&
            !loadingOlder
          ) {
            onLoadOlder();
          }
        }}
        onScrollEnd={(e) => {
          smoothTarget.current = null;
          if (!jumping.current) return;
          const el = e.currentTarget;
          jumping.current = false;
          atBottom.current = true;
          follow(el, false);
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
          {items.map((item) => {
            const fold = folds.get(item.id);
            const expanded = choices.get(item.id) === true;
            const arriving =
              !history &&
              !reduced &&
              item.kind === "event" &&
              item.event.type === "assistant";
            return (
              <div
                key={item.id}
                data-enter={batch.active.includes(item.id) || undefined}
                onAnimationEnd={(e) => {
                  if (
                    e.target === e.currentTarget &&
                    e.animationName === "chat-rise"
                  )
                    setBatch((current) => ({
                      ...current,
                      active: current.active.filter((id) => id !== item.id),
                    }));
                }}
                data-event-id={item.id}
                data-event-ids={
                  fold && !expanded
                    ? [...item.ids, ...fold.hidden].join(" ")
                    : item.ids.join(" ")
                }
                className={cn(
                  "-mx-(--space-sm) flex min-w-0 flex-col px-(--space-sm) [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]",
                  "data-enter:animate-chat-rise",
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
                  <MarkdownArrival.Provider
                    value={
                      !arriving
                        ? "history"
                        : batch.appended.includes(item.id)
                          ? "new"
                          : "update"
                    }
                  >
                    <ChatItemRow
                      finalAnswer={answers.has(item.id)}
                      item={item}
                      openIds={openIds}
                      onOpenChange={toggleGroup}
                      localAnswers={localAnswers}
                    />
                  </MarkdownArrival.Provider>
                )}
                {fold && (
                  <div className="mt-2 flex flex-wrap items-center gap-1 text-muted-foreground">
                    {fold.hidden.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={expanded}
                        onClick={() => {
                          const el = scrollRef.current;
                          if (el) {
                            jumping.current = false;
                            smoothTarget.current = null;
                            el.scrollTo({
                              top: el.scrollTop,
                              behavior: "instant",
                            });
                          }
                          toggleGroup([item.id], !expanded);
                        }}
                      >
                        <ChevronRight
                          aria-hidden="true"
                          className={cn("size-4", expanded && "rotate-90")}
                        />
                        {fold.label}
                      </Button>
                    )}
                    {fold.cost !== undefined && (
                      <span className="text-xs tabular-nums">
                        {"$" + fold.cost.toFixed(2)}
                      </span>
                    )}
                    {fold.files.length > 0 && (
                      <TurnChanges files={fold.files} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <ActivityRow
            working={working}
            events={events}
            activity={activity}
            status={status}
            summary={summary}
          />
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
  return (
    <ChatAttachmentContext.Provider
      value={{
        ...sources,
        openPicture: (key, opener) => {
          const initial = chatPictures(events, sources).find(
            (item) => item.key === key,
          );
          if (initial) setPicture({ initial, opener });
        },
      }}
    >
      {list}
      {picture && (
        <ChatPictureDialog
          pictures={chatPictures(events, sources)}
          initial={picture.initial}
          onClose={() => setPicture(null)}
          restoreFocus={(key) => {
            const target = picture.opener.isConnected
              ? picture.opener
              : contentRef.current?.querySelector<HTMLButtonElement>(
                  `[data-picture-key="${CSS.escape(key)}"]`,
                );
            if (target) {
              target.focus({ preventScroll: true });
              return;
            }
            const content = contentRef.current;
            if (!content) return;
            content.tabIndex = -1;
            content.addEventListener(
              "blur",
              () => content.removeAttribute("tabindex"),
              { once: true },
            );
            content.focus({ preventScroll: true });
          }}
        />
      )}
    </ChatAttachmentContext.Provider>
  );
}
