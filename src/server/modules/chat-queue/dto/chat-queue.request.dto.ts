import { z } from "zod";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";
const KEY_MAX = 512;
const key = z
  .string("invalid-key")
  .min(1, "invalid-key")
  .max(KEY_MAX, "invalid-key");
export const ownerQuery = z.object({ owner: key });
export const messageParams = z.object({ id: z.uuid("invalid-id") });
export const revisionBody = z.strictObject({
  rev: z.int("invalid-rev").positive("invalid-rev"),
});
export const editBody = revisionBody.extend({
  text: z
    .string("invalid-text")
    .min(1, "invalid-text")
    .max(SESSION_INPUT_MAX, "invalid-text"),
});
export const releaseBody = z.strictObject({
  sessionId: key,
  holdId: z.uuid("invalid-hold-id"),
});
export const holdBody = z.discriminatedUnion(
  "force",
  [
    z.object({
      force: z.literal(false).optional(),
      holdId: z.uuid("invalid-hold-id").optional(),
    }),
    z.object({
      force: z.literal(true),
      sessionId: key,
      runId: key,
    }),
  ],
  "invalid-interrupt",
);
