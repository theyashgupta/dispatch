import { z } from "zod";

const TOOL_INPUT_MAX = 256 * 1024;
const QUESTION_MAX = 8 * 1024;
const QUESTIONS_MAX = 16;

const invalidInput = { error: "invalid-tool-input" } as const;

/**
 * The PreToolUse payload of one AskUserQuestion call.
 *
 * @remarks The question limits match what the chat can show and answer in full. A larger question
 * is refused, so the script stays silent and the terminal dialog shows it.
 */
export const holdQuestionSchema = z.object({
  tool_name: z.literal("AskUserQuestion", { error: "invalid-tool-name" }),
  tool_use_id: z
    .string({ error: "invalid-tool-use-id" })
    .regex(/^[\w-]{1,128}$/, { error: "invalid-tool-use-id" }),
  tool_input: z
    .looseObject(
      {
        questions: z
          .array(
            z.looseObject(
              {
                question: z
                  .string(invalidInput)
                  .min(1, invalidInput)
                  .refine((q) => q.length <= QUESTION_MAX, invalidInput),
              },
              invalidInput,
            ),
            invalidInput,
          )
          .min(1, invalidInput)
          .max(QUESTIONS_MAX, invalidInput),
      },
      invalidInput,
    )
    .refine((v) => JSON.stringify(v).length <= TOOL_INPUT_MAX, invalidInput),
  agent_id: z.unknown().optional(),
});

export type HoldQuestionInput = z.infer<typeof holdQuestionSchema>;
