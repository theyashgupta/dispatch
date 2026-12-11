import { ChevronDown, Folder, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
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

const SCRATCH_VALUE = "";

interface ChatFolderControlProps {
  folder: string | null;
  workspaces: readonly string[];
  recent: readonly string[];
  onPick: (folder: string | null) => void;
  onBrowse: () => void;
}

export function ChatFolderControl({
  folder,
  workspaces,
  recent,
  onPick,
  onBrowse,
}: ChatFolderControlProps) {
  const label = folderLabel(folder);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-44 min-w-0 gap-1.5 text-xs data-[state=open]:bg-accent"
          aria-label={`Folder: ${folder ?? SCRATCH_FOLDER_LABEL}`}
          title={folder ?? SCRATCH_FOLDER_LABEL}
        >
          <Folder aria-hidden="true" />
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
