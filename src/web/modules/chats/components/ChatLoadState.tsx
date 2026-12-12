import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";

interface ChatLoadStateProps {
  failed: boolean;
  onRetry: () => void;
  onNewChat: () => void;
}

export function ChatLoadState({
  failed,
  onRetry,
  onNewChat,
}: ChatLoadStateProps) {
  if (!failed) {
    return (
      <div className="flex flex-auto items-center justify-center gap-(--space-sm) text-sm text-muted-foreground">
        <Spinner aria-hidden={true} />
        Loading chat
      </div>
    );
  }
  return (
    <Empty className="flex-auto">
      <EmptyHeader>
        <EmptyTitle className="text-base font-semibold">
          Couldn't load this chat
        </EmptyTitle>
        <EmptyDescription>
          It may not exist. Try again, or start a new chat.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-(--space-sm)">
        <Button variant="secondary" size="md" onClick={onRetry}>
          Try again
        </Button>
        <Button variant="primary" size="md" onClick={onNewChat}>
          New chat
        </Button>
      </EmptyContent>
    </Empty>
  );
}
