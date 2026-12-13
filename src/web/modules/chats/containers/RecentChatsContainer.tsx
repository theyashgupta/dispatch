import {
  useLocation,
  useRouteContext,
  useRouter,
} from "@tanstack/react-router";
import { pageLocation, parseRoute } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { ChatDeleteDialog } from "@/modules/chats/components/ChatDeleteDialog";
import { RecentChatList } from "@/modules/chats/components/RecentChatList";
import {
  sidebarChats,
  sidebarSections,
} from "@/modules/chats/domain/chat-history";
import { chatMark } from "@/modules/chats/domain/chat-state";
import { useChatListQuery } from "@/queries/chat-list-queries";
import { useChatActions } from "./use-chat-actions";

export function RecentChatsContainer() {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const pathname = useLocation({ select: (l) => l.pathname });
  const route = parseRoute(`#${pathname}`);
  const activeId = route.page === "chat" ? (route.id ?? null) : null;
  const chats = useChatListQuery().data ?? [];
  const actions = useChatActions(activeId);
  const byId = new Map(chats.map((c) => [c.id, c]));
  const shown = sidebarChats(
    chats.map((c) => ({
      id: c.id,
      title: c.title,
      mark: chatMark(c.state),
      pinned: c.pinnedAt !== undefined,
      ...(c.pinnedAt === undefined ? {} : { pinnedAt: c.pinnedAt }),
    })),
    activeId,
  );
  const withChat = (
    id: string,
    run: (chat: (typeof chats)[number]) => void,
  ) => {
    const chat = byId.get(id);
    if (chat !== undefined) run(chat);
  };
  return (
    <>
      <RecentChatList
        sections={sidebarSections(shown.chats)}
        hidden={shown.hidden}
        activeId={activeId}
        renamingId={actions.renamingId}
        pinningIds={actions.pinningIds}
        onOpen={(id) =>
          void router.navigate({
            href: pageLocation({ page: "chat", id }, boardKey),
          })
        }
        onShowAll={() =>
          void router.navigate({
            href: pageLocation({ page: "chats" }, boardKey),
          })
        }
        onRename={actions.startRename}
        onSaveTitle={actions.saveTitle}
        onCancelRename={actions.cancelRename}
        onTogglePin={(id) => withChat(id, actions.togglePin)}
        onMakeTicket={(id) => withChat(id, actions.makeTicket)}
        onDelete={(id) => withChat(id, actions.askDelete)}
      />
      {actions.deleteDialog && <ChatDeleteDialog {...actions.deleteDialog} />}
    </>
  );
}
