import { useMemo, useState, type ReactNode } from "react";
import type { Element, ElementContent } from "hast";
import rehypeHighlight from "rehype-highlight";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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

type Layout = "unified" | "split";

function DiffLayout({
  view,
  setView,
}: {
  view: Layout;
  setView: (view: Layout) => void;
}) {
  return (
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
  );
}

const highlight = rehypeHighlight();
const aliases: Record<string, string> = {
  tsx: "typescript",
  jsx: "javascript",
  mts: "typescript",
  cts: "typescript",
  mjs: "javascript",
  cjs: "javascript",
  h: "c",
  hpp: "cpp",
  sh: "bash",
  html: "xml",
  svg: "xml",
  toml: "ini",
};

/** Each side needs its own parser state across the lines of a comment or string. */
function colorLines(path: string, lines: string[]): ReactNode[] {
  const suffix = path.split("/").at(-1)?.split(".").at(-1)?.toLowerCase() ?? "";
  if (!suffix || !lines.length) return lines;
  const language = Object.hasOwn(aliases, suffix) ? aliases[suffix] : suffix;
  const source = lines.join("\n");
  const code: Element = {
    type: "element",
    tagName: "code",
    properties: { className: ["language-" + language] },
    children: [{ type: "text", value: source }],
  };
  const pre: Element = {
    type: "element",
    tagName: "pre",
    properties: {},
    children: [code],
  };
  const unsupported = (): never => {
    throw new Error("Unsupported language");
  };
  try {
    highlight(
      { type: "root", children: [pre] },
      {
        path,
        basename: path,
        dirname: "",
        extname: "." + suffix,
        stem: path,
        cwd: "",
        history: [path],
        data: {},
        messages: [],
        value: source,
        map: undefined,
        result: undefined,
        stored: false,
        message: unsupported,
        fail: unsupported,
        info: unsupported,
      },
    );
  } catch {
    return lines;
  }
  const rows: ReactNode[][] = [[]];
  function visit(node: ElementContent, parent = "") {
    if (node.type === "element") {
      const names = node.properties.className;
      const classes = Array.isArray(names) ? names.join(" ") : parent;
      for (const child of node.children) visit(child, classes);
    } else if (node.type === "text") {
      node.value.split("\n").forEach((part, i) => {
        if (i) rows.push([]);
        const row = rows[rows.length - 1];
        if (part)
          row.push(
            parent ? (
              <span key={row.length} className={parent}>
                {part}
              </span>
            ) : (
              part
            ),
          );
      });
    }
  }
  for (const child of code.children) visit(child);
  return rows.length === lines.length ? rows : lines;
}

const colors = new WeakMap<
  DiffHunk,
  { path: string; rows: ReturnType<typeof colorHunk> }
>();

function coloredHunk(path: string, hunk: DiffHunk) {
  const cached = colors.get(hunk);
  if (cached?.path === path) return cached.rows;
  const rows = colorHunk(path, hunk);
  colors.set(hunk, { path, rows });
  return rows;
}

function colorHunk(path: string, hunk: DiffHunk) {
  const rows = unifiedRows(hunk);
  const left = colorLines(
    path,
    rows.filter((row) => row.kind !== "added").map((row) => row.text),
  );
  const right = colorLines(
    path,
    rows.filter((row) => row.kind !== "removed").map((row) => row.text),
  );
  let oldIndex = 0;
  let newIndex = 0;
  const unified = rows.map((row) => {
    const before = row.kind === "added" ? null : left[oldIndex++];
    const after = row.kind === "removed" ? null : right[newIndex++];
    return { ...row, content: after ?? before };
  });
  oldIndex = 0;
  newIndex = 0;
  const split = splitRows(hunk).map((row) => ({
    ...row,
    before: row.left ? left[oldIndex++] : null,
    after: row.right ? right[newIndex++] : null,
  }));
  return { unified, split };
}

interface ChatDiffProps {
  layout?: Layout;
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
  content,
  target = false,
}: {
  cell: DiffCell | null;
  content: ReactNode;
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
        {content}
      </span>
    </div>
  );
}

export function ChatDiff({
  path,
  added,
  removed,
  hunks,
  layout,
  truncated,
  target,
}: ChatDiffProps) {
  const [view, setView] = useState<Layout>("unified");
  const colored = useMemo(
    () => hunks.map((hunk) => coloredHunk(path, hunk)),
    [path, hunks],
  );
  return (
    <div className="flex min-w-0 flex-col gap-(--space-xs)">
      <div className="overflow-hidden rounded-md border border-border">
        <div className="flex min-w-0 items-center gap-(--space-sm) border-b border-border bg-muted px-(--space-sm) py-(--space-xs)">
          <FileTypeIcon path={path} />
          <span
            title={path}
            className={cn(
              "min-w-0 flex-auto font-mono text-xs text-foreground",
              layout === undefined ? "truncate" : "wrap-anywhere",
            )}
          >
            {path}
          </span>
          <ChatDiffStat added={added} removed={removed} />
          {layout === undefined && <DiffLayout view={view} setView={setView} />}
        </div>
        <div className="overflow-x-auto font-mono text-xs leading-(--line-label)">
          {!hunks.length && (
            <p className="p-2 text-muted-foreground">
              The changed lines are unavailable. Open the file to review it.
            </p>
          )}
          {hunks.map((hunk, i) => (
            <div
              key={`${hunk.oldStart}:${hunk.newStart}:${i}`}
              className="border-b border-border py-(--space-xs) last:border-b-0"
            >
              {(layout ?? view) === "unified"
                ? colored[i].unified.map((row, j) => (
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
                        {row.content}
                      </span>
                    </div>
                  ))
                : colored[i].split.map((row, j) => (
                    <div key={j} className="grid grid-cols-2 gap-px">
                      <SplitCell cell={row.left} content={row.before} />
                      <SplitCell
                        cell={row.right}
                        content={row.after}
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

interface TurnChangesProps {
  files: () => ChatDiffProps[];
  added: number;
  removed: number;
}

export function TurnChanges({
  files: buildFiles,
  added,
  removed,
}: TurnChangesProps) {
  const [view, setView] = useState<Layout>("unified");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="View changes">
          View changes <ChatDiffStat added={added} removed={removed} />
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-5/6 flex-col sm:max-w-5xl"
      >
        <TurnFiles
          files={buildFiles}
          added={added}
          removed={removed}
          view={view}
          setView={setView}
        />
      </DialogContent>
    </Dialog>
  );
}

function TurnFiles({
  files: buildFiles,
  added,
  removed,
  view,
  setView,
}: TurnChangesProps & { view: Layout; setView: (view: Layout) => void }) {
  const files = useMemo(() => buildFiles(), [buildFiles]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pr-6">
        <DialogTitle>
          {files.length === 1
            ? "1 file changed"
            : files.length + " files changed"}
        </DialogTitle>
        <ChatDiffStat added={added} removed={removed} />
        <DiffLayout view={view} setView={setView} />
      </div>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        {files.map((file) => (
          <div key={file.path} className="shrink-0">
            <ChatDiff {...file} layout={view} />
          </div>
        ))}
      </div>
    </>
  );
}
