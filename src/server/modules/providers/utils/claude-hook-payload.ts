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
 * The payload fields the hook handler reads; any other body reads as none, so it never fails.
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

/**
 * Warn-once latch for a Stop payload whose last_assistant_message is missing or non-string —
 * the payload-shape regression guard: a CLI upgrade that drops the field degrades to the pane
 * watcher with one content-free log line, never a crash or per-turn log spam.
 */
let warnedStopShape = false;

export type ClaudeHookBody = z.infer<typeof hookBodySchema>;

/** Parse before checking the Stop shape so malformed inputs still degrade safely. */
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
  return body;
}
