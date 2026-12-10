export interface ReviewPayloadComment {
  path: string;
  line: number;
  side: "RIGHT";
  body: string;
}

export type ReviewEvent = "COMMENT" | "APPROVE";

export interface ReviewPayload {
  commit_id: string;
  event: ReviewEvent;
  body: string;
  comments: ReviewPayloadComment[];
}

/** The review body GitHub shows: the trimmed summary, then one bullet per finding whose line is not in the diff. */
export function reviewBodyText(
  summary: string,
  body: readonly { file: string; line: number; comment: string }[],
): string {
  const bullets = body.map(
    (f) => `- ${f.file}:${f.line}: ${f.comment.trim().replace(/\n/g, "\n  ")}`,
  );
  return [summary.trim(), bullets.join("\n")]
    .filter((part) => part !== "")
    .join("\n\n");
}
