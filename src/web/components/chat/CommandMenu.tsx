import { useEffect, useRef } from "react";
import { Folder } from "lucide-react";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import type { FileMention } from "../../../shared/file-mentions.js";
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

interface FileMenuProps {
  id: string;
  activeIndex: number;
  files: readonly FileMention[] | null | undefined;
  onPick: (item: FileMention) => void;
}

export function FileMenu({ id, activeIndex, files, onPick }: FileMenuProps) {
  const active = useRef<HTMLDivElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, files]);
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Files and folders"
      className="absolute inset-x-0 bottom-full z-10 mb-(--space-xs) max-h-60 overflow-y-auto rounded-xl border border-border bg-popover p-(--space-xs) text-popover-foreground shadow-md"
    >
      {files?.length ? (
        files.map((item, i) => (
          <div
            key={item.path}
            ref={i === activeIndex ? active : undefined}
            id={commandOptionId(id, i)}
            role="option"
            aria-selected={i === activeIndex}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(item);
            }}
            className={cn(
              "flex min-h-7 cursor-pointer items-center gap-(--space-sm) rounded-sm px-2 py-1.5 text-sm select-none",
              i === activeIndex && "bg-(--accent-soft) text-(--accent-text)",
            )}
          >
            {item.kind === "directory" ? (
              <Folder className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <FileTypeIcon path={item.path} />
            )}
            <span title={item.path} className="min-w-0 truncate">
              {item.path}
              {item.kind === "directory" ? "/" : ""}
            </span>
          </div>
        ))
      ) : (
        <div
          role="status"
          className="px-2 py-1.5 text-sm text-muted-foreground"
        >
          {files === undefined
            ? "Searching files and folders…"
            : files === null
              ? "Could not load files or folders."
              : "No matching files or folders."}
        </div>
      )}
    </div>
  );
}
