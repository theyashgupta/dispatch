import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface StopButtonProps {
  shortcut: boolean;
  pending: boolean;
  paired: boolean;
  onStop: () => void;
}

export function StopButton({
  pending,
  onStop,
  shortcut,
  paired,
}: StopButtonProps) {
  return (
    <>
      {shortcut && !pending && (
        <span
          aria-hidden="true"
          className="hidden text-xs text-muted-foreground @md/chat:inline"
        >
          Esc to stop
        </span>
      )}
      {!paired && !pending && (
        <span aria-hidden="true" className="size-8 shrink-0 @md/chat:hidden" />
      )}
      <Button
        variant="danger"
        size={pending ? "sm" : "icon-md"}
        className={pending ? "h-9" : "size-9 rounded-(--radius-pill)"}
        aria-label={pending ? "Stopping" : "Stop"}
        aria-keyshortcuts={shortcut ? "Escape" : undefined}
        disabled={pending}
        onClick={onStop}
      >
        {pending ? (
          <>
            <Spinner aria-hidden={true} />
            Stopping
          </>
        ) : (
          <Square aria-hidden={true} className="size-3 fill-current" />
        )}
      </Button>
    </>
  );
}
