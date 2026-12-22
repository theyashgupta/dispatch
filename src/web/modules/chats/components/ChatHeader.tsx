import { useRef } from "react";
import { Ellipsis, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortFolderName } from "@/modules/chats/domain/chat-home";
import { ChatRowMenu } from "./ChatRowMenu";
import { ChatTitleInput } from "./ChatTitleInput";

interface ChatHeaderProps {
  title: string;
  folder: string;
  branch?: string;
  permission: string;
  pinned: boolean;
  renaming: boolean;
  onRename: () => void;
  onSaveTitle: (title: string) => void;
  onCancelRename: () => void;
  onTogglePin: () => void;
  onMakeTicket: () => void;
  onDelete: () => void;
  links: { key: string; cardId: string; label: string }[];
  onOpenLink: (cardId: string) => void;
  onNewChat: () => void;
  onClearContext: () => void;
  clearDisabledReason: string | null;
}

export function ChatHeader({
  title,
  folder,
  branch,
  permission,
  pinned,
  renaming,
  onRename,
  onSaveTitle,
  onCancelRename,
  onTogglePin,
  onMakeTicket,
  onDelete,
  links,
  onOpenLink,
  onNewChat,
  onClearContext,
  clearDisabledReason,
}: ChatHeaderProps) {
  const inputBox = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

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
          onMakeTicket={onMakeTicket}
          onDelete={onDelete}
          onNewChat={onNewChat}
          onClearContext={onClearContext}
          clearDisabledReason={clearDisabledReason}
        />
      </div>
      {links.length > 0 && (
        <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-(--space-sm) text-xs">
          {links.map((link) => (
            <Button
              key={link.key}
              variant="link"
              className="min-h-6 max-w-full truncate text-xs"
              title={link.label}
              onClick={() => onOpenLink(link.cardId)}
            >
              {link.label}
            </Button>
          ))}
        </p>
      )}
      {branch ? (
        <p className="m-0 flex w-fit max-w-full min-w-0 flex-nowrap items-center gap-(--space-xs) overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
          <GitBranch
            aria-hidden="true"
            className="size-3.5 shrink-0 text-foreground"
          />
          <span
            title={branch}
            className="relative min-w-0 flex-1 truncate font-medium text-foreground"
          >
            <span className="sr-only">Branch </span>
            {branch}
          </span>
          <span aria-hidden="true" className="shrink-0">
            ·
          </span>
          <span
            className="max-w-20 min-w-0 truncate sm:max-w-32"
            title={folder}
          >
            {shortFolderName(folder)}
          </span>
          <span aria-hidden="true" className="shrink-0">
            ·
          </span>
          <span className="shrink-0">{permission}</span>
        </p>
      ) : (
        <p className="m-0 flex min-w-0 flex-wrap gap-x-(--space-sm) text-xs text-muted-foreground">
          <span className="max-w-full min-w-0 truncate" title={folder}>
            Folder: {folder}
          </span>
          <span aria-hidden="true">·</span>
          <span>{permission}</span>
        </p>
      )}
    </div>
  );
}
