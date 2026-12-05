import type { PrDetail } from "../../../../shared/types.js";
import type { PrRow } from "../../../../shared/pr-rows.js";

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
