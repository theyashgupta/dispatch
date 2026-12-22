import { z } from "zod";
import { fieldsOf, parseOrThrow } from "../../../shared/http/index.js";

const MAX_PENDING = 50;
const MAX_FIELD = 200;
const PROMPT_LEAD = 64;

const pendingField = z
  .string()
  .transform((text) => text.slice(0, MAX_FIELD))
  .optional()
  .catch(undefined);

/**
 * One pending work list of a turn end. Entries over the cap are cut and a malformed list reads as missing.
 *
 * @remarks The command and the prompt of an entry stay out, because they can hold a secret.
 */
const pendingList = z
  .array(z.unknown())
  .transform((list) => list.slice(0, MAX_PENDING))
  .pipe(
    z.array(
      z
        .object({
          id: pendingField,
          type: pendingField,
          status: pendingField,
          description: pendingField,
          schedule: pendingField,
        })
        .catch({}),
    ),
  )
  .optional()
  .catch(undefined);

/**
 * The payload fields the hook handler reads. Any other body reads as none, so it never fails.
 *
 * @remarks Only the lead of a prompt passes, enough to tell a task notification from a user reply.
 */
const hookBodySchema = z.preprocess(
  fieldsOf,
  z.object({
    hook_event_name: z.unknown().optional(),
    last_assistant_message: z.unknown().optional(),
    session_id: z.unknown().optional(),
    tool_name: z.unknown().optional(),
    tool_input: z.unknown().optional(),
    tool_use_id: z.unknown().optional(),
    error: z.unknown().optional(),
    transcript_path: z.unknown().optional(),
    source: z.string().max(32).optional().catch(undefined),
    agent_id: z.unknown().optional(),
    prompt: z
      .string()
      .transform((text) => text.trimStart().slice(0, PROMPT_LEAD))
      .optional()
      .catch(undefined),
    prompt_id: z.string().max(256).optional().catch(undefined),
    stop_hook_active: z.boolean().optional().catch(undefined),
    background_tasks: pendingList,
    session_crons: pendingList,
  }),
);

const displaySchema = z
  .object({
    message_id: z.string().min(1),
    turn_id: z.string().min(1),
    index: z.number().int().nonnegative(),
    final: z.boolean(),
    delta: z.string(),
  })
  .transform(({ message_id, turn_id, index, final, delta }) => ({
    id: message_id,
    turn: turn_id,
    index,
    final,
    text: delta,
  }));

let warnedStopShape = false;

export type ClaudeHookBody = z.infer<typeof hookBodySchema> & {
  display?: z.infer<typeof displaySchema> | null;
  promptTurn?: string | null;
};

/**
 * Parse before checking the Stop shape so malformed inputs still degrade safely.
 *
 * @remarks A CLI upgrade that drops the field degrades to the pane watcher with one content-free log line.
 */
export function ingestClaudeHook(raw: unknown): ClaudeHookBody {
  const body = parseOrThrow(hookBodySchema, raw);
  if (
    body.hook_event_name === "Stop" &&
    typeof body.last_assistant_message !== "string" &&
    !warnedStopShape
  ) {
    warnedStopShape = true;
    console.warn(
      "[hooks] Stop payload without a string last_assistant_message; degrading to the pane watcher",
    );
  }
  if (body.hook_event_name === "MessageDisplay") {
    const parsed = displaySchema.safeParse(raw);
    return {
      ...body,
      display: body.agent_id == null && parsed.success ? parsed.data : null,
    };
  }
  if (body.hook_event_name === "UserPromptSubmit" && body.agent_id == null) {
    const turn = z.object({ turn_id: z.string().min(1) }).safeParse(raw);
    return { ...body, promptTurn: turn.success ? turn.data.turn_id : null };
  }
  return body;
}
