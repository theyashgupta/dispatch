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
      <div className="flex flex-col items-end gap-1">
        <Button size="sm" disabled={reason !== null} onClick={onOpen}>
          <GitMerge aria-hidden="true" />
          Squash and merge
        </Button>
        {reason && (
          <span
            className="max-w-64 text-right text-xs text-muted-foreground"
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
          error={error}
          cancelLabel="Cancel"
          confirmLabel="Squash and merge"
          pending={merging}
          onClose={onClose}
          onConfirm={onMerge}
        >
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Into</dt>
            <dd className="m-0 font-mono text-xs leading-5">{base}</dd>
            <dt className="text-muted-foreground">From</dt>
            <dd className="m-0 font-mono text-xs leading-5 wrap-anywhere">
              {head} at {headSha.slice(0, 7)}
            </dd>
            <dt className="text-muted-foreground">Checks</dt>
            <dd className="m-0">{checksText}</dd>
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
