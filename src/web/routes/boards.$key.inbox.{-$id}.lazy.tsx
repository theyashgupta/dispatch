import { createLazyFileRoute } from "@tanstack/react-router";
import { InboxView } from "@/modules/inbox";

export const Route = createLazyFileRoute("/boards/$key/inbox/{-$id}")({
  component: InboxView,
});
