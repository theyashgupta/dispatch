import type { HookBody } from "./in-progress-rule.js";

const at = (
  prompt_id: string,
  hook_event_name: string,
  rest: Record<string, unknown> = {},
): HookBody => ({
  session_id: "conv-invented-1",
  prompt_id,
  hook_event_name,
  ...rest,
});

const bash = { tool_name: "Bash", tool_use_id: "toolu_invented_1" };
const nothing = { background_tasks: [], session_crons: [] };

/** The captured events of one turn that a Stop hook continued after its first turn end. */
export const CONTINUED_TURN: HookBody[] = [
  at("prompt-1", "UserPromptSubmit", { prompt: "Say hello, then go on." }),
  at("prompt-1", "Stop", {
    stop_hook_active: false,
    last_assistant_message: "HELLO",
    ...nothing,
  }),
  at("prompt-1", "PostToolUse", bash),
  at("prompt-1", "Stop", {
    stop_hook_active: true,
    last_assistant_message: "CONTINUED",
    ...nothing,
  }),
];

/** The captured events of a turn that left a background shell, up to the turn that its end starts. */
export const BACKGROUND_SHELL: HookBody[] = [
  at("prompt-2", "UserPromptSubmit", { prompt: "Run it in the background." }),
  at("prompt-2", "PostToolUse", bash),
  at("prompt-2", "Stop", {
    stop_hook_active: false,
    last_assistant_message: "FIXES PUSHED",
    background_tasks: [
      {
        id: "shell-1",
        type: "shell",
        status: "running",
        description: "Run the suite in background",
        command: "invented-secret-command",
      } as NonNullable<HookBody["background_tasks"]>[number],
    ],
    session_crons: [],
  }),
  at("prompt-3", "UserPromptSubmit", {
    prompt:
      "<task-notification>\n<task-id>shell-1</task-id>\n<status>completed</status>",
  }),
  at("prompt-3", "Stop", {
    stop_hook_active: false,
    last_assistant_message: "The background shell finished.",
    ...nothing,
  }),
];
