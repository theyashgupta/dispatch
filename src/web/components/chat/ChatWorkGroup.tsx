import { memo, useRef, useCallback, useLayoutEffect } from "react";
import { Layers } from "lucide-react";
import type { StreamAnswer } from "../../../shared/stream-session.js";
import {
  groupScrollPinned,
  runningRowOffset,
} from "../../../shared/chat-scroll.js";
import { Spinner } from "@/components/ui/spinner";
import type {
  ChatItem,
  ChatWorkGroup as WorkGroup,
} from "../../../shared/chat-groups.js";
import { localAnswerFor } from "../../../shared/chat-resolved.js";
import { ChatDisclosure } from "./ChatDisclosure";
import { type MessageEdit, ChatEventRow } from "./ChatEventRow";

type LocalAnswers = Readonly<Record<string, StreamAnswer>>;

interface ChatWorkGroupProps {
  group: WorkGroup;
  open: boolean;
  onOpenChange: (ids: string[], open: boolean) => void;
  localAnswers?: LocalAnswers;
}

function WorkGroupRow({
  group,
  open,
  onOpenChange,
  localAnswers,
}: ChatWorkGroupProps) {
  const pinned = useRef(true);
  const revealedTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      pinned.current = true;
      revealedTop.current = null;
    }
  }, [open]);
  const revealRunningRow = useCallback((row: HTMLDivElement | null) => {
    const body = row?.parentElement;
    if (!row || !body) return;
    const reveal = () => {
      const bounds = row.getBoundingClientRect();
      const top = body.getBoundingClientRect().top;
      const offset = runningRowOffset(
        body.clientHeight,
        bounds.top - top,
        bounds.bottom - top,
        pinned.current,
      );
      if (offset !== 0) {
        body.scrollTop += offset;
        revealedTop.current = body.scrollTop;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(body);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <ChatDisclosure
      icon={<Layers className="size-4" />}
      label={group.summary}
      open={open}
      onOpenChange={(next) => onOpenChange(group.ids, next)}
      onContentScroll={({ currentTarget: body }) => {
        pinned.current = groupScrollPinned(body, revealedTop.current);
        revealedTop.current = null;
      }}
      contentClassName="ms-5 -me-(--space-sm) max-h-96 overflow-y-auto px-(--space-sm)"
      trailing={
        <>
          {group.failedCount > 0 && (
            <span className="shrink-0 text-sm text-destructive-text">
              {`${group.failedCount} failed`}
            </span>
          )}
          {group.runningIds.length > 0 && <Spinner className="size-3.5" />}
        </>
      }
    >
      {group.events.map((event) => (
        <div
          key={event.id}
          className="min-w-0 shrink-0"
          ref={
            event.id === group.runningIds.at(-1) ? revealRunningRow : undefined
          }
        >
          <ChatEventRow
            event={event}
            running={group.runningIds.includes(event.id)}
            localAnswer={localAnswerFor(localAnswers, event)}
          />
        </div>
      ))}
    </ChatDisclosure>
  );
}

export const ChatWorkGroup = memo(WorkGroupRow);

interface ChatItemRowProps {
  edit?: MessageEdit;
  finalAnswer?: boolean;
  item: Exclude<ChatItem, { kind: "subagents" }>;
  openIds: ReadonlySet<string>;
  onOpenChange: (ids: string[], open: boolean) => void;
  localAnswers?: LocalAnswers;
}

export function ChatItemRow({
  edit,
  finalAnswer,
  item,
  openIds,
  onOpenChange,
  localAnswers,
}: ChatItemRowProps) {
  return item.kind === "group" ? (
    <ChatWorkGroup
      group={item}
      open={item.ids.some((id) => openIds.has(id))}
      onOpenChange={onOpenChange}
      localAnswers={localAnswers}
    />
  ) : (
    <ChatEventRow
      edit={edit}
      event={item.event}
      finalAnswer={finalAnswer}
      running={item.running}
      localAnswer={localAnswerFor(localAnswers, item.event)}
    />
  );
}
