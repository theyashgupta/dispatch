import { PanelAlert } from "@/components/chat/PanelNotice";
import { Button } from "@/components/ui/button";
import type { SessionNoticeView } from "../domain/live-resume-failure.js";

interface SessionMoveNoticeProps {
  notice: SessionNoticeView;
  pending: boolean;
  error: string | null;
  onMove: () => void;
  onOpen: () => void;
}

export function SessionMoveNotice({
  notice,
  pending,
  error,
  onMove,
  onOpen,
}: SessionMoveNoticeProps) {
  const move = notice.action === "move";
  return (
    <div
      data-testid="live-resume-failure"
      className="flex min-w-0 flex-col items-start gap-(--space-sm) wrap-anywhere"
    >
      <PanelAlert>
        {notice.text}
        {move && error && <span className="block">{error}</span>}
      </PanelAlert>
      {notice.action && (
        <Button
          size="sm"
          disabled={move && pending}
          onClick={move ? onMove : onOpen}
        >
          {move ? (pending ? "Moving…" : "Move in terminal") : "Open Terminal"}
        </Button>
      )}
    </div>
  );
}
