import { useRef, type ReactNode } from "react";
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
}

export function ChatRowMenu({
  trigger,
  pinned,
  pinPending = false,
  onRename,
  onTogglePin,
  onMakeTicket,
  onDelete,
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
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
