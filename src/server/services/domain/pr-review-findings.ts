import { z } from "zod";
import {
  FINDING_SEVERITIES,
  type FindingsFile,
} from "../../../shared/pr-review.js";

const TEXT_MAX = 4000;

const FINDINGS_MAX = 200;

/** The findings file a review session writes, version 1. */
export const findingsFileSchema = z.object({
  version: z.literal(1),
  headSha: z.string().min(1),
  status: z.enum(["running", "done"]),
  summary: z.string().max(TEXT_MAX).optional(),
  findings: z
    .array(
      z.object({
        id: z
          .string()
          .regex(
            /^[A-Za-z0-9._:-]{1,200}$/,
            "id must be 1 to 200 of A-Z, a-z, 0-9, dot, underscore, colon or hyphen",
          ),
        file: z
          .string()
          .min(1)
          .max(1000)
          .refine(
            // eslint-disable-next-line no-control-regex
            (file) => !/[\x00-\x1f\x7f]/.test(file),
            "file must not hold control characters",
          ),
        line: z.number().int().positive(),
        severity: z.enum(FINDING_SEVERITIES),
        comment: z.string().min(1).max(TEXT_MAX),
        reason: z.string().max(TEXT_MAX),
        state: z.enum(["open", "fixed"]).optional(),
      }),
    )
    .max(FINDINGS_MAX)
    .refine(
      (findings) => new Set(findings.map((f) => f.id)).size === findings.length,
      "finding ids must be unique",
    ),
});

/** Parse the text of a findings file, or answer the first problem as one readable line. */
export function parseFindingsFile(
  text: string,
): { ok: true; file: FindingsFile } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "findings file is not valid JSON" };
  }
  const result = findingsFileSchema.safeParse(json);
  if (result.success) return { ok: true, file: result.data };
  const issue = result.error.issues[0];
  const where = issue?.path.length ? issue.path.join(".") : "file";
  return { ok: false, error: `${where}: ${issue?.message ?? "invalid"}` };
}
