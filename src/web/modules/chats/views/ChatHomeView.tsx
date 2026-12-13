import { ChatHomeContainer } from "@/modules/chats/containers/ChatHomeContainer";

interface ChatHomeViewProps {
  fromCardId?: string;
}

export function ChatHomeView({ fromCardId }: ChatHomeViewProps) {
  return <ChatHomeContainer key={fromCardId} fromCardId={fromCardId} />;
}
