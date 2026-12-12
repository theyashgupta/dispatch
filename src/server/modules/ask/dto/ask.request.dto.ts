import { z } from "zod";
import { ASK_LIMITS } from "../../../../shared/types.js";

const turnSchema = z.object(
  {
    role: z.enum(["user", "assistant"], "invalid ask"),
    text: z
      .string("invalid ask")
      .refine((text) => text.length <= ASK_LIMITS.turnText, "invalid ask"),
  },
  "invalid ask",
);

/** The `POST /ask` body, checked against `ASK_LIMITS`; the question comes out trimmed. */
export const askSchema = z.object(
  {
    question: z
      .string("invalid ask")
      .transform((question) => question.trim())
      .refine(
        (question) => question !== "" && question.length <= ASK_LIMITS.question,
        "invalid ask",
      ),
    history: z
      .array(turnSchema, "invalid ask")
      .refine((history) => history.length <= ASK_LIMITS.turns, "invalid ask"),
  },
  "invalid ask",
);
