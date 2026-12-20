import { z } from "zod";
import { parseBoardKey } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";

export const INVALID_BOARD = "invalid-board";

export const archiveListQuerySchema = z.object({
  board: z
    .string(INVALID_BOARD)
    .transform((raw, ctx): BoardKey => {
      const key = parseBoardKey(raw);
      if (key === null) {
        ctx.addIssue({ code: "custom", message: INVALID_BOARD });
        return z.NEVER;
      }
      return key;
    })
    .optional(),
});
