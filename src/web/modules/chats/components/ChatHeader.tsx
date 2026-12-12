import { useRef } from "react";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChatRowMenu } from "./ChatRowMenu";
import { ChatTitleInput } from "./ChatTitleInput";

interface ChatHeaderProps {
  title: string;
  folder: string;
  permission: string;
  pinned: boolean;
  renaming: boolean;
  onRename: () => void;
  onSaveTitle: (title: string) => void;
  onCancelRename: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

export function ChatHeader({
  title,
  folder,
  permission,
  pinned,
  renaming,
  onRename,
  onSaveTitle,
  onCancelRename,
  onTogglePin,
  onDelete,
}: ChatHeaderProps) {
  const inputBox = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  /**
   * Move focus to the menu trigger before the rename input unmounts.
   *
   * @remarks Only a keyboard end (Enter or Escape) still has focus in the input. A blur end means
   * the person moved focus on purpose, so the focus stays where it went.
   */
  function restoreFocus() {
    if (inputBox.current?.contains(document.activeElement) === true) {
      trigger.current?.focus();
    }
  }

  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-(--space-xs) border-b border-border px-(--space-lg) py-(--space-sm)">
      <div className="flex min-w-0 items-center gap-(--space-xs)">
        {renaming ? (
          <div ref={inputBox} className="min-w-0 flex-1">
            <ChatTitleInput
              title={title}
              onSave={(next) => {
                restoreFocus();
                onSaveTitle(next);
              }}
              onCancel={() => {
                restoreFocus();
                onCancelRename();
              }}
            />
          </div>
        ) : (
          <h2
            className="m-0 min-w-0 flex-1 truncate text-base font-semibold text-foreground"
            title={title}
            onDoubleClick={onRename}
          >
            {title}
          </h2>
        )}
        <ChatRowMenu
          trigger={
            <Button
              ref={trigger}
              variant="ghost"
              size="icon-sm"
              aria-label="Chat actions"
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          }
          pinned={pinned}
          onRename={onRename}
          onTogglePin={onTogglePin}
          onDelete={onDelete}
        />
      </div>
      <p className="m-0 flex min-w-0 flex-wrap gap-x-(--space-sm) text-xs text-muted-foreground">
        <span className="min-w-0 truncate" title={folder}>
          Folder: {folder}
        </span>
        <span aria-hidden="true">·</span>
        <span>{permission}</span>
      </p>
    </div>
  );
}
