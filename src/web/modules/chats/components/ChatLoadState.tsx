import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";

const COPY = {
  chat: {
    loading: "Loading chat",
    title: "Couldn't load this chat",
    description: "It may not exist. Try again, or start a new chat.",
    retry: "Try again",
  },
  list: {
    loading: "Loading chats",
    title: "Couldn't load your chats",
    description: "Retry, or start a new chat.",
    retry: "Retry",
  },
} as const;

interface ChatLoadStateProps {
  failed: boolean;
  variant?: keyof typeof COPY;
  onRetry: () => void;
  onNewChat: () => void;
}

export function ChatLoadState({
  failed,
  variant = "chat",
  onRetry,
  onNewChat,
}: ChatLoadStateProps) {
  const copy = COPY[variant];
  if (!failed) {
    return (
      <div className="flex flex-auto items-center justify-center gap-(--space-sm) text-sm text-muted-foreground">
        <Spinner aria-hidden={true} />
        {copy.loading}
      </div>
    );
  }
  return (
    <Empty className="flex-auto">
      <EmptyHeader>
        <EmptyTitle className="text-base font-semibold">
          {copy.title}
        </EmptyTitle>
        <EmptyDescription>{copy.description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-(--space-sm)">
        <Button variant="secondary" size="md" onClick={onRetry}>
          {copy.retry}
        </Button>
        <Button variant="primary" size="md" onClick={onNewChat}>
          New chat
        </Button>
      </EmptyContent>
    </Empty>
  );
}
