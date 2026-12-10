import { FolderGit2, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ReviewContextLine } from "@/modules/pull-requests/domain/pr-review";

export function PrReviewContext({
  line,
  onChange,
}: {
  line: ReviewContextLine;
  onChange?: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 break-all" title={line.clonePath}>
            {line.clonePath}
          </span>
        </span>
        {line.base && <span>{line.base}</span>}
        {line.extras && (
          <span className="min-w-0 truncate" title={line.extraPaths.join("\n")}>
            {line.extras}
          </span>
        )}
        {onChange && (
          <Button
            variant="ghost"
            size="sm"
            className="font-sans"
            aria-label="Change the folder and repositories"
            onClick={onChange}
          >
            Change
          </Button>
        )}
      </p>
      {line.warnings.map((warning) => (
        <Alert key={warning} role="status">
          <TriangleAlert aria-hidden="true" className="text-(--status-stale)" />
          <AlertDescription className="text-foreground">
            {warning}
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}
