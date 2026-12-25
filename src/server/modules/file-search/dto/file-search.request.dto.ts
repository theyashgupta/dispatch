import { z } from "zod";
import { FILE_QUERY_MAX } from "../../../../shared/file-mentions.js";
const invalid = { error: "invalid-file-query" };
export const fileQuerySchema = z.strictObject(
  {
    q: z
      .string(invalid)
      .refine((q) => q.length <= FILE_QUERY_MAX, invalid)
      .default(""),
  },
  invalid,
);
