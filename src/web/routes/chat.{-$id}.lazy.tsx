import { createLazyFileRoute } from "@tanstack/react-router";
import { ChatHomeView, ChatView } from "@/modules/chats";

export const Route = createLazyFileRoute("/chat/{-$id}")({
  component: ChatRoute,
});

function ChatRoute() {
  const { id } = Route.useParams();
  return id === undefined ? <ChatHomeView /> : <ChatView id={id} />;
}
