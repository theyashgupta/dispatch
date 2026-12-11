import { GitMerge } from "lucide-react";
import {
  mergeBlockReason,
  type PrMergeInfo,
} from "../../../../shared/pr-merge.js";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface PrMergeActionProps {
  info: PrMergeInfo;
  title: string;
  number: number;
  base: string;
  head: string;
  headSha: string;
  checksText: string;
  failing: number;
  open: boolean;
  merging: boolean;
  error: string | null;
  onOpen: () => void;
  onClose: () => void;
  onMerge: () => void;
}

export function PrMergeAction({
  info,
  title,
  number,
  base,
  head,
  headSha,
  checksText,
  failing,
  open,
  merging,
  error,
  onOpen,
  onClose,
  onMerge,
}: PrMergeActionProps) {
  if (!info.canMerge) return null;
  const reason = info.squashAllowed
    ? mergeBlockReason(info.mergeableState)
    : "This repository does not allow squash merges.";
  return (
    <>
      <div className="flex flex-col items-start gap-1 @3xl:items-end">
        <Button size="sm" disabled={reason !== null} onClick={onOpen}>
          <GitMerge aria-hidden="true" />
          Squash and merge
        </Button>
        {reason && (
          <span
            className="max-w-64 text-xs text-muted-foreground @3xl:text-right"
            data-testid="pr-merge-reason"
          >
            {reason}
          </span>
        )}
      </div>
      {open && (
        <ConfirmDialog
          label={`Squash and merge #${number}`}
          title={`Squash and merge #${number}?`}
          description={title}
          descriptionClassName="wrap-anywhere"
          error={error}
          cancelLabel="Cancel"
          confirmLabel="Squash and merge"
          pending={merging}
          onClose={onClose}
          onConfirm={onMerge}
        >
          <dl className="m-0 flex flex-col gap-1 text-sm">
            <div className="flex gap-3">
              <dt className="w-14 shrink-0 text-muted-foreground">Into</dt>
              <dd className="m-0 font-mono text-xs leading-5">{base}</dd>
            </div>
            <div className="flex gap-3">
              <dt className="w-14 shrink-0 text-muted-foreground">From</dt>
              <dd className="m-0 min-w-0 font-mono text-xs leading-5 wrap-anywhere">
                {head} at {headSha.slice(0, 7)}
              </dd>
            </div>
            <div className="flex gap-3">
              <dt className="w-14 shrink-0 text-muted-foreground">Checks</dt>
              <dd className="m-0">{checksText}</dd>
            </div>
          </dl>
          {failing > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                {failing === 1 ? "1 check is" : `${failing} checks are`}{" "}
                failing.
                {info.mergeableState === "unstable" &&
                  " GitHub lets the merge through because no failing check is required."}
              </AlertDescription>
            </Alert>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
