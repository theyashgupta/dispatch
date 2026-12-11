import { FolderInput } from "lucide-react";
import type { BoardKey } from "../../../../shared/types.js";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { keepOpenOnParentMenuFocus } from "../domain/submenu-focus";

interface MoveBoardMenuItemProps {
  identifier: string;
  boards: { key: BoardKey; name: string }[];
  disabledReason: string | null;
  onSelect: (board: BoardKey) => void;
}

export function MoveBoardMenuItem({
  identifier,
  boards,
  disabledReason,
  onSelect,
}: MoveBoardMenuItemProps) {
  if (disabledReason != null) {
    return (
      <>
        <DropdownMenuItem disabled title={disabledReason}>
          <FolderInput aria-hidden="true" />
          Move to board
        </DropdownMenuItem>
        <DropdownMenuLabel className="pt-0 text-xs font-normal text-muted-foreground">
          {disabledReason}
        </DropdownMenuLabel>
      </>
    );
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FolderInput aria-hidden="true" />
        Move to board
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          aria-label={`Move ${identifier} to board`}
          aria-labelledby={undefined}
          onFocusOutside={keepOpenOnParentMenuFocus}
          collisionPadding={8}
          className="max-h-(--radix-dropdown-menu-content-available-height) w-60 max-w-(--radix-dropdown-menu-content-available-width) min-w-0 overflow-x-hidden overflow-y-auto rounded-(--radius-lg) px-0 py-1 shadow-(--shadow-float)"
        >
          {boards.map((board) => (
            <DropdownMenuItem
              key={board.key}
              className="min-h-11 gap-(--space-sm) rounded-none px-(--space-lg) py-0 text-base"
              onSelect={() => onSelect(board.key)}
            >
              <span className="flex-auto truncate">{board.name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {board.key}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}
