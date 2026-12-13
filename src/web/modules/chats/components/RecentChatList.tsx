import { useRef } from "react";
import { Ellipsis } from "lucide-react";
import {
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import type { SidebarSection } from "@/modules/chats/domain/chat-history";
import type { ChatMark } from "@/modules/chats/domain/chat-state";
import { ChatRowMenu } from "./ChatRowMenu";
import { ChatTitleInput } from "./ChatTitleInput";

export interface RecentChatRow {
  id: string;
  title: string;
  mark: ChatMark | null;
  pinned: boolean;
}

interface RecentChatListProps {
  sections: readonly SidebarSection<RecentChatRow>[];
  hidden: number;
  activeId: string | null;
  renamingId: string | null;
  pinningIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onShowAll: () => void;
  onRename: (id: string) => void;
  onSaveTitle: (id: string, title: string) => void;
  onCancelRename: () => void;
  onTogglePin: (id: string) => void;
  onMakeTicket: (id: string) => void;
  onDelete: (id: string) => void;
}

const ROW_CLASS =
  "font-medium text-base text-muted-foreground hover:text-muted-foreground data-[active=true]:hover:text-(--accent-text)";

export function RecentChatList({
  sections,
  hidden,
  activeId,
  renamingId,
  pinningIds,
  onOpen,
  onShowAll,
  onRename,
  onSaveTitle,
  onCancelRename,
  onTogglePin,
  onMakeTicket,
  onDelete,
}: RecentChatListProps) {
  const { setOpenMobile } = useSidebar();
  const refocusId = useRef<string | null>(null);
  if (sections.length === 0) return null;
  return (
    <>
      <SidebarGroupLabel className="h-auto rounded-none pt-2 pb-1 font-medium text-muted-foreground">
        Chats
      </SidebarGroupLabel>
      {sections.map((section) => (
        <div
          key={section.name ?? "recent"}
          role={section.name === null ? undefined : "group"}
          aria-label={section.name ?? undefined}
        >
          {section.name === null ? null : (
            <p className="m-0 px-2 pt-1 pb-0.5 text-xs text-muted-foreground">
              {section.name}
            </p>
          )}
          <SidebarMenu className="gap-0">
            {section.chats.map((chat) => (
              <SidebarMenuItem key={chat.id}>
                {chat.id === renamingId ? (
                  <ChatTitleInput
                    title={chat.title}
                    className="px-1 py-0.5"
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
                  <>
                    <SidebarMenuButton
                      type="button"
                      isActive={chat.id === activeId}
                      aria-current={chat.id === activeId ? "page" : undefined}
                      className={ROW_CLASS}
                      onClick={() => {
                        onOpen(chat.id);
                        setOpenMobile(false);
                      }}
                      onDoubleClick={() => onRename(chat.id)}
                    >
                      <span
                        className="min-w-0 flex-1 truncate"
                        title={chat.title}
                      >
                        {chat.title}
                      </span>
                      {chat.mark === "working" ? (
                        <Spinner aria-label="Working" className="shrink-0" />
                      ) : chat.mark === "needs-you" ? (
                        <span className="flex shrink-0 items-center gap-1 text-xs text-(--accent-text)">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-(--accent)"
                          />
                          Needs you
                        </span>
                      ) : null}
                    </SidebarMenuButton>
                    <ChatRowMenu
                      trigger={
                        <SidebarMenuAction
                          ref={(el) => {
                            if (el === null || refocusId.current !== chat.id) {
                              return;
                            }
                            refocusId.current = null;
                            el.focus();
                          }}
                          showOnHover
                          aria-label={`Actions for ${chat.title}`}
                        >
                          <Ellipsis aria-hidden="true" />
                        </SidebarMenuAction>
                      }
                      pinned={chat.pinned}
                      pinPending={pinningIds.has(chat.id)}
                      onRename={() => onRename(chat.id)}
                      onTogglePin={() => onTogglePin(chat.id)}
                      onMakeTicket={() => onMakeTicket(chat.id)}
                      onDelete={() => onDelete(chat.id)}
                    />
                  </>
                )}
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </div>
      ))}
      {hidden > 0 ? (
        <SidebarMenu className="gap-0">
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              className={ROW_CLASS}
              onClick={() => {
                onShowAll();
                setOpenMobile(false);
              }}
            >
              Show all chats
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      ) : null}
    </>
  );
}
