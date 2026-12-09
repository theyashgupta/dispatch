import { useState } from "react";
import type { DiffHunk } from "../../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  splitRows,
  unifiedRows,
  type DiffCell,
  type DiffLineKind,
} from "@/modules/detail/domain/chat-diff";

const LINE_TONE: Record<DiffLineKind, string> = {
  context: "",
  added: "bg-ok-soft",
  removed: "bg-danger-soft",
};

const MARK: Record<DiffLineKind, string> = {
  context: " ",
  added: "+",
  removed: "-",
};

const NO =
  "w-10 shrink-0 pr-(--space-sm) text-right text-muted-foreground select-none";

interface ChatDiffProps {
  hunks: DiffHunk[];
  truncated: boolean;
}

function SplitCell({ cell }: { cell: DiffCell | null }) {
  return (
    <div
      className={cn(
        "flex min-w-0",
        cell == null ? "bg-muted" : LINE_TONE[cell.kind],
      )}
    >
      <span className={NO}>{cell?.no ?? ""}</span>
      <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
        {cell?.text ?? ""}
      </span>
    </div>
  );
}

export function ChatDiff({ hunks, truncated }: ChatDiffProps) {
  const [view, setView] = useState<"unified" | "split">("unified");
  return (
    <div className="flex flex-col gap-(--space-xs)">
      <ToggleGroup
        type="single"
        variant="segmented"
        value={view}
        onValueChange={(next) => {
          if (next === "unified" || next === "split") setView(next);
        }}
        aria-label="Diff layout"
        className="self-end"
      >
        <ToggleGroupItem value="unified" className="h-6 text-xs">
          Unified
        </ToggleGroupItem>
        <ToggleGroupItem value="split" className="h-6 text-xs">
          Split
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="overflow-x-auto rounded-md border border-border font-mono text-xs leading-(--line-label)">
        {hunks.map((hunk, i) => (
          <div
            key={`${hunk.oldStart}:${hunk.newStart}:${i}`}
            className="border-b border-border py-(--space-xs) last:border-b-0"
          >
            {view === "unified"
              ? unifiedRows(hunk).map((row, j) => (
                  <div
                    key={j}
                    className={cn("flex min-w-0", LINE_TONE[row.kind])}
                  >
                    <span className={NO}>{row.oldNo ?? ""}</span>
                    <span className={NO}>{row.newNo ?? ""}</span>
                    <span className="w-3 shrink-0 text-muted-foreground select-none">
                      {MARK[row.kind]}
                    </span>
                    <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
                      {row.text}
                    </span>
                  </div>
                ))
              : splitRows(hunk).map((row, j) => (
                  <div key={j} className="grid grid-cols-2 gap-px">
                    <SplitCell cell={row.left} />
                    <SplitCell cell={row.right} />
                  </div>
                ))}
          </div>
        ))}
      </div>
      {truncated && (
        <div className="text-xs text-muted-foreground">
          This diff was shortened for display.
        </div>
      )}
    </div>
  );
}
