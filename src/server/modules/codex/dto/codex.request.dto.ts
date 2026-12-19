import { z } from "zod";

const invalidRefresh = { error: "invalid-refresh" } as const;

export const codexStatusQuerySchema = z.object(
  { refresh: z.literal("1", invalidRefresh).optional() },
  invalidRefresh,
);
