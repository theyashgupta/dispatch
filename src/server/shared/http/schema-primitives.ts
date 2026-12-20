import { z } from "zod";

export const MARKER_ERROR = "content contains the DISPATCH_STATUS marker";

export function fieldsOf(body: unknown): unknown {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? body
    : {};
}

export const boundedText = (max: number, code: string) =>
  z
    .string(code)
    .transform((raw) => raw.trim())
    .refine((text) => text !== "" && text.length <= max, code);

export const intText = (code: string) =>
  z
    .string(code)
    .regex(/^\d+$/, code)
    .transform(Number)
    .refine(Number.isSafeInteger, code);

export const forceBodySchema = z.preprocess(
  fieldsOf,
  z.object({
    force: z
      .unknown()
      .optional()
      .transform((force) => force === true),
  }),
);

/**
 * Run a shared `{ ok, error }` parser as a schema, so its messages stay the client error codes.
 *
 * @remarks The field is optional so a missing key reaches `parse` instead of failing in zod.
 */
export function fromResult<T>(
  parse: (
    input: unknown,
  ) => { ok: true; value: T } | { ok: false; error: string },
) {
  return z
    .unknown()
    .optional()
    .transform((input, ctx) => {
      const result = parse(input);
      if (!result.ok) {
        ctx.addIssue({ code: "custom", message: result.error });
        return z.NEVER;
      }
      return result.value;
    });
}

export const booleanFilter = (code: string) =>
  z.enum(["true", "false"], code).transform((flag) => flag === "true");

export function unknownFieldError(
  fallback = "invalid-body",
): (issue: { code: string }) => string {
  return (issue) =>
    issue.code === "unrecognized_keys" ? "unknown-field" : fallback;
}
