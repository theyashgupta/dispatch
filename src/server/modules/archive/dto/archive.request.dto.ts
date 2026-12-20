import { z } from "zod";
import { parseBoardKey } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";

export const INVALID_BOARD = "invalid-board";

/**
 * The `GET /archive` query: an optional `board` key.
 *
 * @remarks A malformed or repeated `board` fails, and the controller answers the typed `invalid-board` 400.
 */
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
