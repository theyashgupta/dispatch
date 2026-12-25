import { Bookmark, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { stashSnippet, type StashEntry } from "./composer-stash";
import { modifier } from "./composer-keys";

interface StashMenuProps {
  entries: StashEntry[];
  open: boolean;
  onOpen: (open: boolean) => void;
  onTake: (entry: StashEntry, remove: boolean) => void;
}

export function StashMenu({ entries, open, onOpen, onTake }: StashMenuProps) {
  if (!open && !entries.length) return null;
  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="self-end"
          aria-label={
            entries.length
              ? `Stashed prompts: ${entries.length}`
              : "Close stash"
          }
        >
          <Bookmark aria-hidden /> Stash {entries.length || null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={16}
        aria-label="Stash"
        className="max-h-64 w-96 max-w-(--radix-popover-content-available-width) overflow-y-auto p-2"
        onCloseAutoFocus={(event) => {
          if (document.activeElement?.matches("[data-composer]"))
            event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "[data-restore]",
            ),
          );
          const index = buttons.findIndex((button) =>
            button.parentElement?.contains(document.activeElement),
          );
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            buttons[(index + delta + buttons.length) % buttons.length]?.focus();
          } else if (
            (event.ctrlKey || event.metaKey) &&
            event.key === "Backspace" &&
            entries[index]
          ) {
            event.preventDefault();
            if (!event.repeat) onTake(entries[index], true);
          } else if (
            event.key === "Enter" &&
            (event.repeat ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.altKey)
          )
            event.preventDefault();
        }}
      >
        {!entries.length && (
          <p className="p-2 text-sm text-muted-foreground">
            Nothing stashed yet. Write a draft and press {modifier}+S to save it
            here.
          </p>
        )}
        {entries.map((entry) => {
          const summary = stashSnippet(entry);
          return (
            <div key={entry.id} className="flex items-center gap-1">
              <Button
                variant="ghost"
                data-restore=""
                className="min-w-0 flex-1 justify-start text-foreground"
                aria-label={`Restore stashed prompt: ${summary}`}
                onClick={() => onTake(entry, false)}
              >
                <span dir="auto" className="truncate">
                  {summary}
                </span>
                {entry.attachments.length > 0 && (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {entry.attachments.length}{" "}
                    {entry.attachments.length === 1 ? "file" : "files"}
                  </span>
                )}
                {entry.droppedNames.length > 0 && (
                  <span className="shrink-0 text-xs text-destructive-text">
                    {entry.droppedNames.length} omitted
                  </span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete stashed prompt"
                onClick={() => onTake(entry, true)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
