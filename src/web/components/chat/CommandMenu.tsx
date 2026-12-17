import {
  commandOptionId,
  type CommandItem,
} from "../../../shared/chat-commands.js";
import { cn } from "@/lib/utils";

interface CommandMenuProps {
  id: string;
  items: readonly CommandItem[];
  activeIndex: number;
  onPick: (item: CommandItem) => void;
}

export function CommandMenu({
  id,
  items,
  activeIndex,
  onPick,
}: CommandMenuProps) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Commands"
      className="absolute inset-x-0 bottom-full z-10 mb-(--space-xs) max-h-60 overflow-y-auto rounded-xl border border-border bg-popover p-(--space-xs) text-popover-foreground shadow-md"
    >
      {items.map((item, i) => (
        <div
          key={item.name}
          id={commandOptionId(id, i)}
          role="option"
          aria-selected={i === activeIndex}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(item);
          }}
          className={cn(
            "flex min-h-7 cursor-pointer items-baseline gap-(--space-sm) rounded-sm px-2 py-1.5 text-sm select-none",
            i === activeIndex && "bg-(--accent-soft) text-(--accent-text)",
          )}
        >
          <span className="shrink-0 font-medium">/{item.name}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {item.description}
          </span>
        </div>
      ))}
    </div>
  );
}
