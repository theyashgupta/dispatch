import type { PostPreviewItem } from "../../../shared/pr-review.js";
import type { ReviewPayload } from "../../../shared/pr-review-payload.js";

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * The right side line numbers of a unified diff patch that GitHub accepts for an inline comment.
 *
 * @remarks Added and context lines count, removed lines do not. A file without a patch (binary or
 * too large) has no such line, so every finding on it goes to the review body.
 */
export function rightSideLines(patch: string | undefined): Set<number> {
  const lines = new Set<number>();
  let right = 0;
  let inHunk = false;
  for (const text of (patch ?? "").split("\n")) {
    const hunk = HUNK.exec(text);
    if (hunk) {
      right = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (inHunk && (text.startsWith("+") || text.startsWith(" "))) {
      lines.add(right);
      right += 1;
    }
  }
  return lines;
}

/** Split findings into the ones GitHub can anchor inline and the ones that move into the body. */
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

/** Build the one review GitHub receives; the event is always COMMENT. */
export function buildReviewPayload(
  headSha: string,
  split: { inline: PostPreviewItem[]; body: PostPreviewItem[] },
  summary?: string,
): ReviewPayload {
  const bullets = split.body.map((f) => `- ${f.file}:${f.line}: ${f.comment}`);
  const parts = [summary?.trim() ?? "", bullets.join("\n")].filter(
    (part) => part !== "",
  );
  return {
    commit_id: headSha,
    event: "COMMENT",
    body: parts.join("\n\n"),
    comments: split.inline.map((f) => ({
      path: f.file,
      line: f.line,
      side: "RIGHT",
      body: f.comment,
    })),
  };
}
