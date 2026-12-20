import type {
  FindingCode,
  PostPreviewItem,
} from "../../../shared/pr-review.js";
import type { DiffHunk } from "../../../shared/transcript-events.js";
import {
  reviewBodyText,
  type ReviewEvent,
  type ReviewPayload,
} from "../../../shared/pr-review-payload.js";

function patchHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  for (const text of patch.split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (head) {
      hunks.push({
        oldStart: Number(head[1]),
        newStart: Number(head[2]),
        lines: [],
      });
    } else if (/^[ +-]/.test(text)) {
      hunks.at(-1)?.lines.push(text);
    }
  }
  return hunks;
}

/**
 * The right side line numbers that GitHub accepts for an inline comment.
 *
 * @remarks Added and context lines count, removed lines do not. A file without a patch (binary or too large) has no such line, so every finding on it goes to the review body.
 */
export function rightSideLines(patch: string | undefined): Set<number> {
  const lines = new Set<number>();
  for (const hunk of patchHunks(patch ?? "")) {
    const at = { old: hunk.oldStart, new: hunk.newStart };
    for (const text of hunk.lines) {
      if (!text.startsWith("-")) lines.add(at.new);
      step(at, text);
    }
  }
  return lines;
}

function step(at: { old: number; new: number }, text: string): void {
  if (!text.startsWith("+")) at.old += 1;
  if (!text.startsWith("-")) at.new += 1;
}

/**
 * The hunk of a patch that holds the right side `line`, cut to `around` lines on each side.
 *
 * @remarks A removed line has no right side number, so a finding never points at one.
 */
export function findingHunk(
  patch: string,
  line: number,
  around = 12,
): { hunk: DiffHunk; truncated: boolean } | null {
  for (const hunk of patchHunks(patch)) {
    const at = { old: hunk.oldStart, new: hunk.newStart };
    const starts = hunk.lines.map((text) => {
      const here = { ...at };
      step(at, text);
      return here;
    });
    const index = hunk.lines.findIndex(
      (text, i) => !text.startsWith("-") && starts[i]?.new === line,
    );
    if (index === -1) continue;
    const from = Math.max(0, index - around);
    const to = Math.min(hunk.lines.length, index + around + 1);
    const first = starts[from] ?? at;
    return {
      hunk: {
        oldStart: first.old,
        newStart: first.new,
        lines: hunk.lines.slice(from, to),
      },
      truncated: from > 0 || to < hunk.lines.length,
    };
  }
  return null;
}

export function findingCode(
  finding: { file: string; line: number },
  files: readonly { filename: string; patch?: string }[],
): FindingCode {
  const patch = files.find((f) => f.filename === finding.file)?.patch;
  const found = patch ? findingHunk(patch, finding.line) : null;
  return found
    ? { kind: "hunk", path: finding.file, line: finding.line, ...found }
    : { kind: "outside-diff" };
}

export function splitFindings(
  findings: readonly Omit<PostPreviewItem, "inDiff">[],
  files: readonly { filename: string; patch?: string }[],
): { inline: PostPreviewItem[]; body: PostPreviewItem[] } {
  const byFile = new Map(
    files.map((f) => [f.filename, rightSideLines(f.patch)]),
  );
  const inline: PostPreviewItem[] = [];
  const body: PostPreviewItem[] = [];
  for (const finding of findings) {
    const inDiff = byFile.get(finding.file)?.has(finding.line) === true;
    (inDiff ? inline : body).push({ ...finding, inDiff });
  }
  return { inline, body };
}

export function buildReviewPayload(
  headSha: string,
  split: { inline: PostPreviewItem[]; body: PostPreviewItem[] },
  summary?: string,
  event: ReviewEvent = "COMMENT",
): ReviewPayload {
  return {
    commit_id: headSha,
    event,
    body: reviewBodyText(summary ?? "", split.body),
    comments: split.inline.map((f) => ({
      path: f.file,
      line: f.line,
      side: "RIGHT",
      body: f.comment,
    })),
  };
}
