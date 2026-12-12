import {
  useLocation,
  useRouteContext,
  useRouter,
} from "@tanstack/react-router";
import { pageLocation, parseRoute } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { RecentChatList } from "@/modules/chats/components/RecentChatList";
import { chatMark, recentChats } from "@/modules/chats/domain/chat-state";
import { useChatsQuery } from "@/modules/chats/queries/chats-queries";

export function RecentChatsContainer() {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const pathname = useLocation({ select: (l) => l.pathname });
  const route = parseRoute(`#${pathname}`);
  const chats = useChatsQuery().data ?? [];
  return (
    <RecentChatList
      chats={recentChats(chats).map((c) => ({
        id: c.id,
        title: c.title,
        mark: chatMark(c.state),
      }))}
      activeId={route.page === "chat" ? (route.id ?? null) : null}
      onOpen={(id) =>
        void router.navigate({
          href: pageLocation({ page: "chat", id }, boardKey),
        })
      }
    />
  );
}
