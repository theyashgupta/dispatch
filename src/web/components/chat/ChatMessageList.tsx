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

interface ScrollAnchor {
  id: string;
  top: number;
}

interface ReadingPosition {
  pinned: boolean;
  anchor: ScrollAnchor | null;
  awaySeq: number | null;
  choices: ReadonlyMap<string, boolean>;
  idleFolds: ReadonlySet<string>;
}

const scrollPositions = new Map<string, ReadingPosition>();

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

type TimelineRow =
  | ChatItem
  | { kind: "fold"; id: string; ids: string[]; start: string };

function itemGap(item: TimelineRow, hasFold: boolean) {
  if (item.kind === "fold") return "pb-(--space-lg)";
  if (item.kind === "event" && item.event.type === "user")
    return hasFold ? undefined : "pb-(--space-lg)";
  return "pb-(--space-sm)";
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
 * Offscreen rows can have different estimated heights when the session reopens.
 *
 * @remarks Adapted from T3 Code apps/web/src/components/chat/MessagesTimeline.tsx (MIT).
 */
function visibleAnchor(
  scroller: HTMLElement,
  content: HTMLElement,
): ScrollAnchor | null {
  const bounds = scroller.getBoundingClientRect();
  const rows = content.children;
  let start = 0;
  let end = rows.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (rows[mid].getBoundingClientRect().bottom <= bounds.top) start = mid + 1;
    else end = mid;
  }
  for (let i = start; i < rows.length; i++) {
    const row = rows[i];
    const id = row.getAttribute("data-event-id");
    if (id === null) continue;
    const top = row.getBoundingClientRect().top;
    return top < bounds.bottom ? { id, top: top - bounds.top } : null;
  }
  return null;
}

function restoreAnchor(
  scroller: HTMLElement,
  content: HTMLElement,
  anchor: ScrollAnchor | null,
) {
  if (!anchor) return;
  const row = rowOf(content, anchor.id);
  if (!row) return;
  const delta = offsetInView(scroller, row) - anchor.top;
  if (Math.abs(delta) >= 0.5) scroller.scrollTop += delta;
}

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
  const jumping = useRef(false);
  const smoothTarget = useRef<number | null>(null);
  const target = useRef(0);
  const lastTop = useRef(0);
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
  const [idleFolds, setIdleFolds] = useState<ReadonlySet<string>>(
    () => saved?.idleFolds ?? new Set(),
  );
  const remembered = active ? idleFolds : undefined;
  const folds = useMemo(
    () => deriveTurnFolds(allEvents, active, live, remembered),
    [allEvents, active, live, remembered],
  );
  if (!active) {
    const keys = Array.from(folds.values(), (fold) => fold.key);
    if (keys.some((key) => !idleFolds.has(key)))
      setIdleFolds(new Set([...idleFolds, ...keys]));
  }
  const { items, rows, expandedFolds, hidden } = useMemo(() => {
    const expandedFolds = new Set<string>();
    const hidden = new Set<string>();
    const footers = new Set<string>();
    for (const fold of folds.values()) {
      if (
        choices.get(fold.key) ??
        (fold.boundaryKey && choices.get(fold.boundaryKey))
      )
        expandedFolds.add(fold.key);
      else for (const key of fold.hidden) hidden.add(key);
      if (fold.footer) footers.add(fold.footer);
    }
    const items = groupChatEvents(
      events.filter((event) => !hidden.has(event.id)),
      active,
      live,
      true,
    );
    const byId = new Map(items.map((item) => [item.id, item]));
    const rows: TimelineRow[] = [];
    for (const event of events) {
      if (footers.has(event.id)) continue;
      const item = byId.get(event.id);
      const fold = folds.get(event.id);
      if (item && event.type === "user") rows.push(item);
      if (fold)
        rows.push({
          kind: "fold",
          id: fold.key,
          ids:
            fold.boundaryKey && fold.boundaryKey !== fold.key
              ? [fold.key, fold.boundaryKey]
              : [fold.key],
          start: event.id,
        });
      if (item && event.type !== "user") rows.push(item);
    }
    return { items, rows, expandedFolds, hidden };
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
  const firstId = rows[0]?.id;
  const summary = useMemo(
    () => subagentSummary(events, live)?.label ?? null,
    [events, live],
  );
  const [initialAnchor] = useState(() => {
    if (saved?.pinned || !saved?.anchor) return null;
    const { id } = saved.anchor;
    return hidden.has(id) || rows.some((row) => row.ids.includes(id))
      ? saved.anchor
      : null;
  });
  const atBottom = useRef(initialAnchor === null);
  const anchor = useRef(initialAnchor);
  const [awaySeq, setAwaySeq] = useState<number | null>(
    initialAnchor ? (saved?.awaySeq ?? null) : null,
  );
  const readThrough = awaySeq ?? newestTopSeq(events) ?? -1;
  useLayoutEffect(() => {
    if (!sessionId || !firstId) return;
    return () => {
      scrollPositions.set(sessionId, {
        pinned: atBottom.current,
        anchor: atBottom.current ? null : anchor.current,
        awaySeq: atBottom.current ? null : readThrough,
        choices,
        idleFolds,
      });
    };
  }, [sessionId, choices, idleFolds, firstId, readThrough]);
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
    if (!scroller || !content || !firstId) return;
    if (atBottom.current) follow(scroller, arrival);
    else {
      restoreAnchor(scroller, content, anchor.current);
      lastTop.current = scroller.scrollTop;
      anchor.current = visibleAnchor(scroller, content);
    }
  }, [rows, firstId, arrival, follow]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller == null || content == null) return;
    const observer = new ResizeObserver(() => {
      if (!atBottom.current && scroller.scrollTop === lastTop.current)
        restoreAnchor(scroller, content, anchor.current);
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
          anchor.current =
            state.pinned || !contentRef.current
              ? null
              : visibleAnchor(el, contentRef.current);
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
          {rows.map((item) => {
            const fold =
              item.kind === "fold" ? folds.get(item.start) : undefined;
            const expanded = item.kind === "fold" && expandedFolds.has(item.id);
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
                  itemGap(item, folds.has(item.id)),
                )}
              >
                {item.kind === "fold" ? null : item.kind === "subagents" ? (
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
                            if (contentRef.current)
                              anchor.current = visibleAnchor(
                                el,
                                contentRef.current,
                              );
                            jumping.current = false;
                            smoothTarget.current = null;
                            el.scrollTo({
                              top: el.scrollTop,
                              behavior: "instant",
                            });
                          }
                          toggleGroup(item.ids, !expanded);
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
                    {fold.files && (
                      <TurnChanges
                        files={fold.files}
                        added={fold.added}
                        removed={fold.removed}
                      />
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
