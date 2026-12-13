import { useRouteContext, useRouter } from "@tanstack/react-router";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { PageHeaderCount } from "@/components/PageHeaderCount";
import { ChatDeleteDialog } from "@/modules/chats/components/ChatDeleteDialog";
import { ChatList } from "@/modules/chats/components/ChatList";
import { ChatLoadState } from "@/modules/chats/components/ChatLoadState";
import { chatFolderText } from "@/modules/chats/domain/chat-home";
import { chatGroups } from "@/modules/chats/domain/chat-history";
import { chatMark } from "@/modules/chats/domain/chat-state";
import { useChatListQuery } from "@/queries/chat-list-queries";
import { useChatActions } from "./use-chat-actions";

export function ChatListHeaderContainer() {
  const count = useChatListQuery().data?.length;
  return count != null ? <PageHeaderCount count={count} /> : null;
}

export function ChatListContainer() {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const query = useChatListQuery();
  const actions = useChatActions(null);
  const go = (id?: string) =>
    void router.navigate({
      href: pageLocation(
        id === undefined ? { page: "chat" } : { page: "chat", id },
        boardKey,
      ),
    });
  if (query.data === undefined) {
    return (
      <ChatLoadState
        failed={query.isError}
        variant="list"
        onRetry={() => void query.refetch()}
        onNewChat={() => go()}
      />
    );
  }
  const chats = query.data;
  const byId = new Map(chats.map((c) => [c.id, c]));
  const now = nowMs();
  const { groups } = chatGroups(
    chats.map((c) => ({
      id: c.id,
      title: c.title,
      folder: chatFolderText(c),
      age: formatAge(c.lastMessageAt, now),
      mark: chatMark(c.state),
      pinned: c.pinnedAt !== undefined,
      lastMessageAt: c.lastMessageAt,
      ...(c.pinnedAt === undefined ? {} : { pinnedAt: c.pinnedAt }),
    })),
    new Date(now),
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
      <ChatList
        groups={groups}
        renamingId={actions.renamingId}
        pinningIds={actions.pinningIds}
        onOpen={go}
        onNewChat={() => go()}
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
