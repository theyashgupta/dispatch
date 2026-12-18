import { z } from "zod";
import { TOOL_INPUT_MAX } from "../../../../shared/stream-session.js";

const QUESTION_MAX = 8 * 1024;
const QUESTIONS_MAX = 16;

const fitsInput = (v: unknown) =>
  Buffer.byteLength(JSON.stringify(v)) <= TOOL_INPUT_MAX;
const invalidInput = { error: "invalid-tool-input" } as const;

/**
 * The PreToolUse payload of one AskUserQuestion call.
 *
 * @remarks The question limits match what the chat can show and answer in full. A larger question
 * is refused, so the script stays silent and the terminal dialog shows it.
 */
const question = z.object({
  hook_event_name: z.literal("PreToolUse").optional(),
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
    .refine(fitsInput, invalidInput),
  agent_id: z.unknown().optional(),
});

const FOLDER_MAX = 4096;
const TOOL_NAME_MAX = 128;
const permission = z.object({
  hook_event_name: z.literal("PermissionRequest"),
  tool_name: z
    .string("invalid-tool-name")
    .min(1, "invalid-tool-name")
    .max(TOOL_NAME_MAX, "invalid-tool-name"),
  tool_input: z.looseObject({}, invalidInput).refine(fitsInput, invalidInput),
  cwd: z
    .string("invalid-folder")
    .min(1, "invalid-folder")
    .max(FOLDER_MAX, "invalid-folder"),
  agent_id: z.unknown().optional(),
});
export const holdQuestionSchema = z.discriminatedUnion(
  "hook_event_name",
  [question, permission],
  { error: "invalid-hook-event" },
);
export const holdIdSchema = z
  .string("invalid-hold-id")
  .regex(/^[0-9]{1,10}-[0-9]{1,12}$/, "invalid-hold-id");
export type HoldQuestionInput = z.infer<typeof question>;
export type HoldPermissionInput = z.infer<typeof permission>;
