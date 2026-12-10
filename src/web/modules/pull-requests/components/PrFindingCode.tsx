import type { FindingCode } from "../../../../shared/pr-review.js";
import { diffStat } from "../../../../shared/chat-diff.js";
import { ChatDiff } from "@/components/chat/ChatDiff";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { Skeleton } from "@/components/ui/skeleton";

interface PrFindingCodeProps {
  file: string;
  line: number;
  code: FindingCode | undefined;
  failed: boolean;
}

const NOTE: Record<"outside-diff" | "unknown" | "failed", string> = {
  "outside-diff":
    "This line is not in the diff. GitHub cannot pin a comment to it, so the comment goes in the review body.",
  unknown:
    "The code of this line is unknown after the new commits. Run the review again to see it.",
  failed: "Dispatch could not read the diff of this pull request from GitHub.",
};

export function PrFindingCode({
  file,
  line,
  code,
  failed,
}: PrFindingCodeProps) {
  if (code?.kind === "hunk") {
    return (
      <section aria-label={`Code at ${file}:${line}`}>
        <ChatDiff
          path={`${code.path}:${code.line}`}
          {...diffStat([code.hunk])}
          hunks={[code.hunk]}
          truncated={code.truncated}
          target={code.line}
        />
      </section>
    );
  }
  return (
    <section
      aria-label={`Code at ${file}:${line}`}
      className="overflow-hidden rounded-md border border-border bg-(--surface-inset)"
    >
      <div className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2 font-mono text-xs">
        <FileTypeIcon path={file} />
        <span className="min-w-0 truncate">
          {file}:{line}
        </span>
      </div>
      {code === undefined && !failed ? (
        <div aria-label="Loading the code" className="flex flex-col gap-2 p-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : (
        <p className="m-0 px-3 py-6 text-sm text-muted-foreground">
          {NOTE[code?.kind ?? "failed"]}
        </p>
      )}
    </section>
  );
}
