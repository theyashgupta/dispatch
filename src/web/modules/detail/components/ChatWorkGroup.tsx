import { memo } from "react";
import { Layers } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { ChatWorkGroup as WorkGroup } from "@/modules/detail/domain/chat-groups";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatEventRow } from "./ChatEventRow";

interface ChatWorkGroupProps {
  group: WorkGroup;
  open: boolean;
  onOpenChange: (ids: string[], open: boolean) => void;
}

function WorkGroupRow({ group, open, onOpenChange }: ChatWorkGroupProps) {
  return (
    <ChatDisclosure
      icon={<Layers className="size-3.5" />}
      label={group.summary}
      open={open}
      onOpenChange={(next) => onOpenChange(group.ids, next)}
      contentClassName="max-h-96 gap-0 overflow-y-auto"
      trailing={
        <>
          {group.failedCount > 0 && (
            <span className="shrink-0 text-xs text-destructive-text">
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
        />
      ))}
    </ChatDisclosure>
  );
}

export const ChatWorkGroup = memo(WorkGroupRow);
