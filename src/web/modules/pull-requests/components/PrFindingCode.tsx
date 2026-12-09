import type { FindingCode } from "../../../../shared/pr-review.js";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";

interface PrFindingCodeProps {
  file: string;
  line: number;
  code: FindingCode | undefined;
}

const NOTE: Record<FindingCode["kind"] | "none", string> = {
  "outside-diff":
    "This line is not in the diff. GitHub cannot pin a comment to it, so the comment goes in the review body.",
  unknown:
    "The code of this line is unknown after the new commits. Run the review again to see it.",
  hunk: "The code view arrives with the chat step.",
  none: "The code view arrives with the chat step.",
};

export function PrFindingCode({ file, line, code }: PrFindingCodeProps) {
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
      <p className="m-0 px-3 py-6 text-sm text-muted-foreground">
        {NOTE[code?.kind ?? "none"]}
      </p>
    </section>
  );
}
