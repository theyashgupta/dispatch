import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export interface MoveToChatBarProps {
  pending: boolean;
  error: string | null;
  offerWhenIdle: boolean;
  queued: boolean;
  onMove: (whenIdle: boolean) => void;
}

export function MoveToChatBar({
  pending,
  error,
  offerWhenIdle,
  queued,
  onMove,
}: MoveToChatBarProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-(--space-sm)">
        {offerWhenIdle && !queued && (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => onMove(true)}
          >
            Move when this turn ends
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => onMove(false)}
        >
          {pending ? (
            <Spinner aria-hidden={true} />
          ) : (
            <MessageSquare aria-hidden="true" />
          )}
          Switch to chat view
        </Button>
      </div>
      {queued && (
        <div className="text-sm text-muted-foreground">
          Moves to chat when this turn ends.
        </div>
      )}
      {error !== null && (
        <div role="alert" className="text-sm text-destructive-text">
          {error}
        </div>
      )}
    </>
  );
}
