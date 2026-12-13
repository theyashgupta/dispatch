import { useRouteContext, useRouter } from "@tanstack/react-router";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { LinkedChatList } from "@/modules/detail/components/LinkedChatList";
import { linkedChats } from "@/modules/detail/domain/card-chats";
import { useChatListQuery } from "@/queries/chat-list-queries";

export function LinkedChatsContainer({ cardId }: { cardId: string }) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const chats = linkedChats(useChatListQuery().data ?? [], cardId);
  if (chats.length === 0) return null;
  return (
    <LinkedChatList
      chats={chats.map((chat) => ({ id: chat.id, title: chat.title }))}
      onOpen={(id) =>
        void router.navigate({
          href: pageLocation({ page: "chat", id }, boardKey),
        })
      }
    />
  );
}
