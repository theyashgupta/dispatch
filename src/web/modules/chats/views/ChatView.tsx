import { ChatPageContainer } from "@/modules/chats/containers/ChatPageContainer";

interface ChatViewProps {
  id: string;
}

export function ChatView({ id }: ChatViewProps) {
  return <ChatPageContainer key={id} id={id} />;
}
