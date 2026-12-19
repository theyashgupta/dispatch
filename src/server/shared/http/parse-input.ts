import type { z } from "zod";
import { ValidationError } from "../errors/index.js";

/**
 * Parse route input with a zod schema.
 *
 * @remarks Schema messages are client-facing error codes, and schema key order sets precedence.
 */
export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(result.error.issues[0]?.message ?? "invalid");
  }
  return result.data;
}
