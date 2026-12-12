import { useRouteContext, useRouter } from "@tanstack/react-router";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { ChatHeader } from "@/modules/chats/components/ChatHeader";
import { ChatLayout } from "@/modules/chats/components/ChatLayout";
import { ChatLoadState } from "@/modules/chats/components/ChatLoadState";
import {
  chatFolderText,
  PERMISSION_LABELS,
} from "@/modules/chats/domain/chat-home";
import { useChatQuery } from "@/modules/chats/queries/chats-queries";
import { ChatContainer } from "./ChatContainer";

interface ChatPageContainerProps {
  id: string;
}

export function ChatPageContainer({ id }: ChatPageContainerProps) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const query = useChatQuery(id);
  const chat = query.data;
  if (chat === undefined) {
    return (
      <ChatLayout header={null}>
        <ChatLoadState
          failed={query.isError}
          onRetry={() => void query.refetch()}
          onNewChat={() =>
            void router.navigate({
              href: pageLocation({ page: "chat" }, boardKey),
            })
          }
        />
      </ChatLayout>
    );
  }
  return (
    <ChatLayout
      header={
        <ChatHeader
          title={chat.title}
          folder={chatFolderText(chat)}
          permission={PERMISSION_LABELS[chat.permissionMode]}
        />
      }
    >
      <ChatContainer key={chat.id} chat={chat} />
    </ChatLayout>
  );
}
