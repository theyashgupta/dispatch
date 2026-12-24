import type { ReactNode } from "react";
import {
  CircleStop,
  Play,
  RotateCw,
  Unplug,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Card as CardModel } from "../../../../shared/types.js";
import {
  useResumeFeedback,
  type ResumeOutcome,
} from "@/components/ui/hooks/use-resume-feedback";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { PanelAlert } from "../../../components/chat/PanelNotice";
import { ResumeTargetLine } from "./ResumeTargetLine";
import { sessionStarting } from "../domain/pause-copy";
import type { ResumeLine } from "../domain/resume-target";

interface SessionResumeControlsProps {
  card: CardModel;
  resume: (id: string) => Promise<ResumeOutcome>;
  onRestart: (card: CardModel) => void;
  stopped?: boolean;
}

export function SessionResumeControls({
  card,
  resume,
  onRestart,
  stopped = false,
}: SessionResumeControlsProps) {
  const { resuming, resumeFailed, watchdogFired, failureCopy, onResume } =
    useResumeFeedback(card, resume);
  const starting = sessionStarting(card);
  const canResume = Boolean(card.workspacePath);
  const resumeLabel = stopped ? "Restart session" : "Resume";

  const restartButton = (
    <Button
      variant="secondary"
      size="sm"
      disabled={starting}
      onClick={() => onRestart(card)}
    >
      <RotateCw aria-hidden="true" />
      Restart
    </Button>
  );

  return (
    <>
      <div className="ml-auto flex items-center gap-(--space-sm)">
        {canResume ? (
          <>
            {resumeFailed && restartButton}
            <LoadingButton
              variant="primary"
              size="sm"
              disabled={starting}
              loading={resuming}
              onClick={onResume}
            >
              {!resuming && <Play aria-hidden="true" />}
              {resumeLabel}
            </LoadingButton>
          </>
        ) : (
          restartButton
        )}
      </div>
      {(watchdogFired || resumeFailed) && (
        <div className="flex basis-full flex-col gap-(--space-sm)">
          {watchdogFired && (
            <PanelAlert>
              Still resuming… the board may be catching up. Try {resumeLabel}{" "}
              again.
            </PanelAlert>
          )}
          {resumeFailed && <PanelAlert>{failureCopy}</PanelAlert>}
        </div>
      )}
    </>
  );
}

interface SessionNoticeProps {
  icon: LucideIcon;
  className: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}

export function SessionNotice({
  icon: Icon,
  className,
  title,
  children,
  action,
}: SessionNoticeProps) {
  return (
    <Alert
      role="status"
      aria-label={title}
      className={cn("rounded-xl px-(--space-lg) py-(--space-md)", className)}
    >
      <Icon aria-hidden="true" />
      <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-(--space-md) gap-y-(--space-sm)">
        <div className="flex min-w-48 flex-1 flex-col gap-(--space-xs)">
          <AlertTitle className="line-clamp-none tracking-normal text-foreground">
            {title}
          </AlertTitle>
          <AlertDescription className="gap-(--space-xs)">
            {children}
          </AlertDescription>
        </div>
        {action}
      </div>
    </Alert>
  );
}

interface SessionLostSectionProps {
  canResume: boolean;
  resumeLine?: ResumeLine;
  stopped?: boolean;
  cleanupLine?: string | null;
  children?: ReactNode;
}

export function SessionLostSection({
  canResume,
  resumeLine,
  stopped = false,
  cleanupLine,
  children,
}: SessionLostSectionProps) {
  return (
    <SessionNotice
      icon={stopped ? CircleStop : Unplug}
      className={
        stopped
          ? "[&>svg]:text-(--status-idle)"
          : "[&>svg]:text-(--status-waiting)"
      }
      title={stopped ? "Session stopped" : "Session lost"}
      action={children}
    >
      <span>
        {stopped
          ? "The workspace, branch and conversation are kept. Restart session reopens the same conversation in the same worktree."
          : canResume
            ? "Resume reopens the same conversation in the same worktree."
            : "The workspace is no longer available. Restart begins a fresh session in the same branch."}
      </span>
      {canResume && resumeLine && <ResumeTargetLine {...resumeLine} />}
      {stopped && cleanupLine && (
        <span className="text-xs text-muted-foreground">{cleanupLine}</span>
      )}
    </SessionNotice>
  );
}
