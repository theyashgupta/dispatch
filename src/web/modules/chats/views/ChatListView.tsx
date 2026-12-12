import { PageColumn } from "@/components/PageColumn";
import { ChatListContainer } from "@/modules/chats/containers/ChatListContainer";

export function ChatListView() {
  return (
    <PageColumn>
      <ChatListContainer />
    </PageColumn>
  );
}
