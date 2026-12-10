import { useState } from "react";
import type { DiffHunk } from "../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  splitRows,
  unifiedRows,
  type DiffCell,
  type DiffLineKind,
} from "../../../shared/chat-diff.js";
import { formatCount } from "../../../shared/format-count.js";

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
  path: string;
  added: number;
  removed: number;
  hunks: DiffHunk[];
  truncated: boolean;
  target?: number;
}

const TARGET = "border-l-2 border-primary font-semibold";

export function ChatDiffStat({
  added,
  removed,
}: {
  added: number;
  removed: number;
}) {
  return (
    <span
      role="group"
      aria-label={`${added} added, ${removed} removed`}
      className="inline-flex shrink-0 items-center gap-(--space-xs) font-mono text-xs tabular-nums"
    >
      <span aria-hidden="true" className="text-(--status-ok)">
        {`+${formatCount(added)}`}
      </span>
      <span aria-hidden="true" className="text-destructive-text">
        {`-${formatCount(removed)}`}
      </span>
    </span>
  );
}

function SplitCell({
  cell,
  target = false,
}: {
  cell: DiffCell | null;
  target?: boolean;
}) {
  return (
    <div
      data-target={target || undefined}
      className={cn(
        "flex min-w-0",
        cell == null ? "bg-muted" : LINE_TONE[cell.kind],
        target && TARGET,
      )}
    >
      <span className={NO}>{cell?.no ?? ""}</span>
      <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
        {cell?.text ?? ""}
      </span>
    </div>
  );
}

export function ChatDiff({
  path,
  added,
  removed,
  hunks,
  truncated,
  target,
}: ChatDiffProps) {
  const [view, setView] = useState<"unified" | "split">("unified");
  return (
    <div className="flex min-w-0 flex-col gap-(--space-xs)">
      <div className="overflow-hidden rounded-md border border-border">
        <div className="flex min-w-0 items-center gap-(--space-sm) border-b border-border bg-muted px-(--space-sm) py-(--space-xs)">
          <FileTypeIcon path={path} />
          <span className="min-w-0 flex-auto truncate font-mono text-xs text-foreground">
            {path}
          </span>
          <ChatDiffStat added={added} removed={removed} />
          <ToggleGroup
            type="single"
            variant="segmented"
            value={view}
            onValueChange={(next) => {
              if (next === "unified" || next === "split") setView(next);
            }}
            aria-label="Diff layout"
          >
            <ToggleGroupItem value="unified" className="h-6 text-xs">
              Unified
            </ToggleGroupItem>
            <ToggleGroupItem value="split" className="h-6 text-xs">
              Split
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="overflow-x-auto font-mono text-xs leading-(--line-label)">
          {hunks.map((hunk, i) => (
            <div
              key={`${hunk.oldStart}:${hunk.newStart}:${i}`}
              className="border-b border-border py-(--space-xs) last:border-b-0"
            >
              {view === "unified"
                ? unifiedRows(hunk).map((row, j) => (
                    <div
                      key={j}
                      data-target={
                        (row.kind !== "removed" && row.newNo === target) ||
                        undefined
                      }
                      className={cn(
                        "flex min-w-0",
                        LINE_TONE[row.kind],
                        row.kind !== "removed" &&
                          row.newNo === target &&
                          TARGET,
                      )}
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
                      <SplitCell
                        cell={row.right}
                        target={row.right !== null && row.right.no === target}
                      />
                    </div>
                  ))}
            </div>
          ))}
        </div>
      </div>
      {truncated && (
        <div className="text-xs text-muted-foreground">
          This diff was shortened for display.
        </div>
      )}
    </div>
  );
}
