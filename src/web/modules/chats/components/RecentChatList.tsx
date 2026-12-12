import {
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import type { ChatMark } from "@/modules/chats/domain/chat-state";

export interface RecentChatRow {
  id: string;
  title: string;
  mark: ChatMark | null;
}

interface RecentChatListProps {
  chats: readonly RecentChatRow[];
  activeId: string | null;
  onOpen: (id: string) => void;
}

const ROW_CLASS =
  "font-medium text-base text-muted-foreground hover:text-muted-foreground data-[active=true]:hover:text-(--accent-text)";

export function RecentChatList({
  chats,
  activeId,
  onOpen,
}: RecentChatListProps) {
  const { setOpenMobile } = useSidebar();
  if (chats.length === 0) return null;
  return (
    <>
      <SidebarGroupLabel className="h-auto rounded-none pt-2 pb-1 font-medium text-muted-foreground">
        Chats
      </SidebarGroupLabel>
      <SidebarMenu className="gap-0">
        {chats.map((chat) => (
          <SidebarMenuItem key={chat.id}>
            <SidebarMenuButton
              type="button"
              isActive={chat.id === activeId}
              aria-current={chat.id === activeId ? "page" : undefined}
              className={ROW_CLASS}
              onClick={() => {
                onOpen(chat.id);
                setOpenMobile(false);
              }}
            >
              <span className="min-w-0 flex-1 truncate" title={chat.title}>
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
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </>
  );
}
