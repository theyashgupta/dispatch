import { createLazyFileRoute } from "@tanstack/react-router";
import { ChatListView } from "@/modules/chats";

export const Route = createLazyFileRoute("/chats/{-$id}")({
  component: ChatListView,
});
