import { createLazyFileRoute } from "@tanstack/react-router";
import { ChatHomeView, ChatView } from "@/modules/chats";

export const Route = createLazyFileRoute("/chat/{-$id}")({
  component: ChatRoute,
});

function ChatRoute() {
  const { id } = Route.useParams();
  const { from, folder, model, effort, account } = Route.useSearch();
  return id === undefined ? (
    <ChatHomeView
      fromCardId={from}
      start={{ folder, model, effort, account }}
    />
  ) : (
    <ChatView id={id} />
  );
}
