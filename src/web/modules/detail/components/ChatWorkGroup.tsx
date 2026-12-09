import { memo } from "react";
import { Layers } from "lucide-react";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import { Spinner } from "@/components/ui/spinner";
import type {
  ChatItem,
  ChatWorkGroup as WorkGroup,
} from "@/modules/detail/domain/chat-groups";
import { localAnswerFor } from "@/modules/detail/domain/chat-resolved";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatEventRow } from "./ChatEventRow";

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
  return (
    <ChatDisclosure
      icon={<Layers className="size-4" />}
      label={group.summary}
      open={open}
      onOpenChange={(next) => onOpenChange(group.ids, next)}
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
        <ChatEventRow
          key={event.id}
          event={event}
          running={group.runningIds.includes(event.id)}
          localAnswer={localAnswerFor(localAnswers, event)}
        />
      ))}
    </ChatDisclosure>
  );
}

export const ChatWorkGroup = memo(WorkGroupRow);

interface ChatItemRowProps {
  item: Exclude<ChatItem, { kind: "subagents" }>;
  openIds: ReadonlySet<string>;
  onOpenChange: (ids: string[], open: boolean) => void;
  localAnswers?: LocalAnswers;
}

export function ChatItemRow({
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
      event={item.event}
      running={item.running}
      localAnswer={localAnswerFor(localAnswers, item.event)}
    />
  );
}
