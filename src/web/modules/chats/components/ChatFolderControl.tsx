import { ChevronDown, Folder, FolderOpen, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  folderLabel,
  SCRATCH_FOLDER_LABEL,
} from "@/modules/chats/domain/chat-home";

import type { WorktreeOption } from "../domain/chat-worktree.js";

const SCRATCH_VALUE = "";

interface ChatFolderControlProps {
  option: WorktreeOption | null;
  onWorktree: (checked: boolean) => void;
  folder: string | null;
  workspaces: readonly string[];
  recent: readonly string[];
  onPick: (folder: string | null) => void;
  onBrowse: () => void;
}

export function ChatFolderControl({
  folder,
  option,
  onWorktree,
  workspaces,
  recent,
  onPick,
  onBrowse,
}: ChatFolderControlProps) {
  const Icon = option?.checked ? GitBranch : Folder;
  const label = folderLabel(folder);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-44 min-w-0 gap-1.5 text-xs data-[state=open]:bg-accent max-sm:min-h-11"
          aria-label={`Folder: ${folder ?? SCRATCH_FOLDER_LABEL}${option?.checked ? ", new worktree" : ""}`}
          title={folder ?? SCRATCH_FOLDER_LABEL}
        >
          <Icon aria-hidden="true" />
          <span className="min-w-0 truncate text-foreground">{label}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-w-80">
        <DropdownMenuRadioGroup
          value={folder ?? SCRATCH_VALUE}
          onValueChange={(value) =>
            onPick(value === SCRATCH_VALUE ? null : value)
          }
        >
          <DropdownMenuRadioItem value={SCRATCH_VALUE}>
            {SCRATCH_FOLDER_LABEL}
          </DropdownMenuRadioItem>
          {workspaces.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Workspaces
              </DropdownMenuLabel>
              {workspaces.map((path) => (
                <DropdownMenuRadioItem key={path} value={path} title={path}>
                  <span className="min-w-0 truncate">{folderLabel(path)}</span>
                </DropdownMenuRadioItem>
              ))}
            </>
          )}
          {recent.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Recent folders
              </DropdownMenuLabel>
              {recent.map((path) => (
                <DropdownMenuRadioItem key={path} value={path} title={path}>
                  <span className="min-w-0 truncate">{folderLabel(path)}</span>
                </DropdownMenuRadioItem>
              ))}
            </>
          )}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onBrowse}>
          <FolderOpen aria-hidden="true" />
          Choose a folder
        </DropdownMenuItem>
        {option && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              className="max-sm:min-h-11"
              checked={option.checked}
              disabled={option.disabled}
              onCheckedChange={(checked) => onWorktree(checked === true)}
            >
              <span className="flex min-w-0 flex-col">
                New worktree for this chat
                {option.hint && (
                  <span className="text-xs text-muted-foreground">
                    {option.hint}
                  </span>
                )}
              </span>
            </DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
