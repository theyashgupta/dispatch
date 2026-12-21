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
