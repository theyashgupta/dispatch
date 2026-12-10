import type { PrDetail } from "../../../../shared/types.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import type { PrReviewSession } from "../../../../shared/pr-review.js";

export type PrTone = "neutral" | "accent" | "danger" | "warning" | "success";

/** The mono line under the title: `owner/repo #N · author · base ← head · head <short sha>`. */
export function prHeaderLine(row: PrRow, detail: PrDetail | null): string {
  const parts = [`${row.repo} #${row.number}`, detail?.author ?? row.author];
  if (detail) {
    parts.push(
      `${detail.base} ← ${detail.head}`,
      `head ${detail.headSha.slice(0, 7)}`,
    );
  }
  return parts.filter((part) => part !== "").join(" · ");
}

/**
 * Summarise the checks of a pull request, for example "1 failing, 5 passed".
 *
 * @remarks The tone is the worst state present: a failing check wins over a pending one.
 */
export function checksSummary(checks: PrDetail["checks"]): {
  text: string;
  tone: PrTone;
} {
  if (checks.length === 0) return { text: "None", tone: "neutral" };
  const count = (state: string) =>
    checks.filter((c) => c.state === state).length;
  const fail = count("fail");
  const pending = count("pending");
  const pass = count("pass");
  const text = [
    fail > 0 ? `${fail} failing` : "",
    pending > 0 ? `${pending} pending` : "",
    pass > 0 ? `${pass} passed` : "",
  ]
    .filter((part) => part !== "")
    .join(", ");
  return {
    text,
    tone: fail > 0 ? "danger" : pending > 0 ? "warning" : "success",
  };
}

/**
 * The line beside the review state on the strip, for example "Review requested from you, opened by mona 3h ago".
 *
 * @remarks The row does not know who asked for the review, so the line names the author, not the requester.
 */
export function briefingContext(
  row: PrRow,
  mine: boolean,
  age: string,
): string {
  const by = mine || row.author === "" ? "" : ` by ${row.author}`;
  const opened = `opened${by}${age === "" ? "" : ` ${age}`}`;
  if (mine) return `Your pull request, ${opened}`;
  if (row.reviewRequestedFromMe) return `Review requested from you, ${opened}`;
  return `O${opened.slice(1)}`;
}

/**
 * Say whether the pull request merged or closed on GitHub, or null while it is open.
 *
 * @remarks The loaded detail wins over the session: a reopened pull request keeps the
 * `stoppedReason` of its old session, and must take a new review.
 */
export function prGone(
  detail: PrDetail | null,
  session: PrReviewSession | null | undefined,
): "merged" | "closed" | null {
  if (detail) return detail.state === "open" ? null : detail.state;
  const reason = session?.stoppedReason;
  return reason === "merged" || reason === "closed" ? reason : null;
}
