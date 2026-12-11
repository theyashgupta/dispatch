import { Undo2 } from "lucide-react";
import type { UnwindDestination } from "../../../../shared/types.js";
import {
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";

interface UnwindMenuItemProps {
  identifier: string;
  title: string;
  onSelect: (to: UnwindDestination) => void;
}

const ROWS: { to: UnwindDestination; label: string; hint: string }[] = [
  { to: "todo", label: "To Do", hint: "Members go back to the board" },
  { to: "inbox", label: "Inbox", hint: "Members leave the board" },
];

export function UnwindMenuItem({
  identifier,
  title,
  onSelect,
}: UnwindMenuItemProps) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger title={title}>
        <Undo2 aria-hidden="true" />
        Unwind
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          aria-label={`Unwind ${identifier}, send members to`}
          aria-labelledby={undefined}
          className="w-60 rounded-(--radius-lg) px-0 py-1 shadow-(--shadow-float)"
        >
          {ROWS.map((row) => (
            <DropdownMenuItem
              key={row.to}
              className="min-h-12 flex-col items-start justify-center gap-0 rounded-none px-(--space-lg) py-0 text-base text-foreground"
              onSelect={() => onSelect(row.to)}
            >
              <span className="font-semibold">{row.label}</span>
              <span className="text-sm text-muted-foreground">{row.hint}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}
