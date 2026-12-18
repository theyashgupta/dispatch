import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface StopButtonProps {
  shortcut: boolean;
  pending: boolean;
  onStop: () => void;
}

export function StopButton({ pending, onStop, shortcut }: StopButtonProps) {
  return (
    <>
      {shortcut && (
        <span
          aria-hidden="true"
          className="hidden text-xs text-muted-foreground @md/chat:inline"
        >
          Esc to stop
        </span>
      )}
      <span aria-hidden="true" className="size-8 shrink-0 @md/chat:hidden" />
      <Button
        variant="danger"
        size="icon-md"
        className="size-9 rounded-(--radius-pill)"
        aria-label="Stop"
        aria-keyshortcuts={shortcut ? "Escape" : undefined}
        disabled={pending}
        onClick={onStop}
      >
        {pending ? (
          <Spinner aria-hidden={true} />
        ) : (
          <Square aria-hidden={true} className="size-3 fill-current" />
        )}
      </Button>
    </>
  );
}
