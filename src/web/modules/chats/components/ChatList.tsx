import { useRef } from "react";
import { Ellipsis } from "lucide-react";
import { ListGroup } from "@/components/ListGroup";
import { ListItemRow } from "@/components/ListItemRow";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import type { ChatGroup } from "@/modules/chats/domain/chat-history";
import type { ChatMark } from "@/modules/chats/domain/chat-state";
import { ChatRowMenu } from "./ChatRowMenu";
import { ChatTitleInput } from "./ChatTitleInput";

export interface ChatListRow {
  id: string;
  title: string;
  folder: string;
  age: string;
  mark: ChatMark | null;
  pinned: boolean;
}

interface ChatListProps {
  groups: readonly ChatGroup<ChatListRow>[];
  renamingId: string | null;
  pinningIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string) => void;
  onSaveTitle: (id: string, title: string) => void;
  onCancelRename: () => void;
  onTogglePin: (id: string) => void;
  onMakeTicket: (id: string) => void;
  onDelete: (id: string) => void;
}

export function ChatList({
  groups,
  renamingId,
  pinningIds,
  onOpen,
  onNewChat,
  onRename,
  onSaveTitle,
  onCancelRename,
  onTogglePin,
  onMakeTicket,
  onDelete,
}: ChatListProps) {
  const refocusId = useRef<string | null>(null);
  if (groups.length === 0) {
    return (
      <Empty className="gap-2 border p-8">
        <EmptyHeader className="max-w-none gap-2">
          <EmptyTitle className="text-base font-semibold">
            No chats yet
          </EmptyTitle>
          <EmptyDescription>
            Start a chat, and it shows here with the date of its last message.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="primary" type="button" size="md" onClick={onNewChat}>
            New chat
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map((group) => (
        <ListGroup
          key={group.name}
          title={group.name}
          count={group.chats.length}
        >
          {group.chats.map((chat) => (
            <ListItemRow
              key={chat.id}
              id={`chat-row-${chat.id}`}
              selected={false}
              unread={false}
              onSelect={() => {
                if (chat.id !== renamingId) onOpen(chat.id);
              }}
              title={
                chat.id === renamingId ? (
                  <ChatTitleInput
                    title={chat.title}
                    onSave={(title, keyboard) => {
                      if (keyboard) refocusId.current = chat.id;
                      onSaveTitle(chat.id, title);
                    }}
                    onCancel={(keyboard) => {
                      if (keyboard) refocusId.current = chat.id;
                      onCancelRename();
                    }}
                  />
                ) : (
                  <span title={chat.title}>{chat.title}</span>
                )
              }
              detail={chat.folder}
              meta={
                <>
                  {chat.mark === "working" ? (
                    <Spinner aria-label="Working" />
                  ) : chat.mark === "needs-you" ? (
                    <span className="text-xs text-(--accent-text)">
                      Needs you
                    </span>
                  ) : null}
                  <span className="shrink-0 text-right text-sm whitespace-nowrap text-muted-foreground">
                    {chat.age}
                  </span>
                  <span
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <ChatRowMenu
                      trigger={
                        <Button
                          ref={(el) => {
                            if (el === null || refocusId.current !== chat.id) {
                              return;
                            }
                            refocusId.current = null;
                            el.focus();
                          }}
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Actions for ${chat.title}`}
                        >
                          <Ellipsis aria-hidden="true" />
                        </Button>
                      }
                      pinned={chat.pinned}
                      pinPending={pinningIds.has(chat.id)}
                      onRename={() => onRename(chat.id)}
                      onTogglePin={() => onTogglePin(chat.id)}
                      onMakeTicket={() => onMakeTicket(chat.id)}
                      onDelete={() => onDelete(chat.id)}
                    />
                  </span>
                </>
              }
            />
          ))}
        </ListGroup>
      ))}
    </div>
  );
}
