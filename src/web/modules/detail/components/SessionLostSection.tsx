import { Play, RotateCw } from "lucide-react";
import type { Card as CardModel } from "../../../../shared/types.js";
import {
  useResumeFeedback,
  type ResumeOutcome,
} from "@/components/ui/hooks/use-resume-feedback";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { PanelAlert, PanelMutedNotice } from "./PanelNotice";
import { ResumeTargetLine } from "./ResumeTargetLine";
import type { ResumeLine } from "../domain/resume-target";

interface SessionResumeControlsProps {
  card: CardModel;
  resume: (id: string) => Promise<ResumeOutcome>;
  onRestart: (card: CardModel) => void;
  stopped?: boolean;
  cleanupLine?: string | null;
}

export function SessionResumeControls({
  card,
  resume,
  onRestart,
  stopped = false,
  cleanupLine,
}: SessionResumeControlsProps) {
  const { resuming, resumeFailed, watchdogFired, failureCopy, onResume } =
    useResumeFeedback(card, resume);
  const canResume = Boolean(card.workspacePath);
  const resumeLabel = stopped ? "Restart session" : "Resume";

  const restartButton = (
    <Button variant="secondary" size="sm" onClick={() => onRestart(card)}>
      <RotateCw aria-hidden="true" />
      Restart
    </Button>
  );

  return (
    <>
      <div className="ml-auto flex items-center gap-(--space-sm)">
        {canResume ? (
          <>
            {stopped && cleanupLine && (
              <span className="text-xs text-muted-foreground">
                {cleanupLine}
              </span>
            )}
            {resumeFailed && restartButton}
            <LoadingButton
              variant="primary"
              size="sm"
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

interface SessionLostSectionProps {
  canResume: boolean;
  resumeLine?: ResumeLine;
  stopped?: boolean;
}

export function SessionLostSection({
  canResume,
  resumeLine,
  stopped = false,
}: SessionLostSectionProps) {
  return (
    <div className="flex flex-col gap-(--space-xs) border-b border-border px-(--space-lg) py-(--space-md)">
      {stopped ? (
        <PanelMutedNotice label="Session stopped">
          The workspace, branch and conversation are kept.
        </PanelMutedNotice>
      ) : (
        <PanelAlert icon>Session lost</PanelAlert>
      )}
      <div className="text-sm font-normal text-muted-foreground">
        {stopped
          ? "Restart session reopens the same conversation in the same worktree"
          : canResume
            ? "Resume reopens the same conversation in the same worktree"
            : "The workspace is no longer available. Restart begins a fresh session in the same branch."}
      </div>
      {canResume && resumeLine && <ResumeTargetLine {...resumeLine} />}
    </div>
  );
}
