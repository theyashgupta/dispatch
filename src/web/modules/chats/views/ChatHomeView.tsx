import {
  ChatHomeContainer,
  type ChatStart,
} from "@/modules/chats/containers/ChatHomeContainer";

interface ChatHomeViewProps {
  fromCardId?: string;
  start?: ChatStart;
}

export function ChatHomeView({ fromCardId, start }: ChatHomeViewProps) {
  const key = [
    fromCardId,
    start?.folder,
    start?.model,
    start?.effort,
    start?.account,
  ].join("|");
  return <ChatHomeContainer key={key} fromCardId={fromCardId} start={start} />;
}
