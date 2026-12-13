import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelSectionHeading } from "./PanelSectionHeading";

interface LinkedChatListProps {
  chats: { id: string; title: string }[];
  onOpen: (id: string) => void;
}

export function LinkedChatList({ chats, onOpen }: LinkedChatListProps) {
  return (
    <div className="flex min-w-0 flex-col gap-(--space-xs)">
      <PanelSectionHeading>Chats</PanelSectionHeading>
      <ul
        aria-label="Linked chats"
        className="m-0 flex min-w-0 list-none flex-col p-0"
      >
        {chats.map((chat) => (
          <li key={chat.id} className="min-w-0">
            <Button
              variant="ghost"
              size="sm"
              className="w-full min-w-0 justify-start px-1 text-sm text-foreground"
              title={chat.title}
              onClick={() => onOpen(chat.id)}
            >
              <MessageSquare aria-hidden="true" />
              <span className="min-w-0 truncate">{chat.title}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
