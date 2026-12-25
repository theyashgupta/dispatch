import { useRef, type ReactNode } from "react";
import { HANDOFF_COMMAND_REASON } from "../../../../shared/chats.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface ChatRowMenuProps {
  trigger: ReactNode;
  pinned: boolean;
  pinPending?: boolean;
  onRename: () => void;
  onTogglePin: () => void;
  onMakeTicket: () => void;
  onDelete: () => void;
  onNewChat?: () => void;
  onClearContext?: () => void;
  clearDisabledReason?: string | null;
}

export function ChatRowMenu({
  trigger,
  pinned,
  pinPending = false,
  onRename,
  onTogglePin,
  onMakeTicket,
  onDelete,
  onNewChat,
  onClearContext,
  clearDisabledReason = null,
}: ChatRowMenuProps) {
  const renaming = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!renaming.current) return;
          renaming.current = false;
          event.preventDefault();
          onRename();
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            renaming.current = true;
          }}
        >
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem disabled={pinPending} onSelect={onTogglePin}>
          {pinned ? "Unpin" : "Pin"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onMakeTicket}>
          Make a ticket
        </DropdownMenuItem>
        {onClearContext && (
          <DropdownMenuItem
            disabled={clearDisabledReason !== null}
            title={clearDisabledReason ?? undefined}
            onSelect={onClearContext}
          >
            {clearDisabledReason === HANDOFF_COMMAND_REASON ? (
              <span className="flex max-w-60 flex-col">
                Clear context
                <span className="text-xs whitespace-normal">
                  {clearDisabledReason}
                </span>
              </span>
            ) : (
              "Clear context"
            )}
          </DropdownMenuItem>
        )}
        {onNewChat && (
          <DropdownMenuItem onSelect={onNewChat}>
            New chat in this folder
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
