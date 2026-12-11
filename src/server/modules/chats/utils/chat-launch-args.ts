import type { ChatPermissionMode } from "../../../../shared/chats.js";
import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";

const PERMISSION_MODE_FLAG = "--permission-mode";
const ASK_MODE = "manual";
const PERMISSION_FLAGS = new Set([DEFAULT_CLAUDE_ARGS, PERMISSION_MODE_FLAG]);
const ASK_DROPPED_FLAGS = new Set([
  ...PERMISSION_FLAGS,
  "--allowedTools",
  "--allowed-tools",
]);

/** Drop each named flag and its value, in both the `--flag value` and the `--flag=value` form. */
function withoutFlags(
  args: readonly string[],
  names: ReadonlySet<string>,
): string[] {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (!names.has(arg.split("=", 1)[0]!)) kept.push(arg);
    else if (
      arg !== DEFAULT_CLAUDE_ARGS &&
      !arg.includes("=") &&
      !(args[i + 1] ?? "-").startsWith("-")
    ) {
      i += 1;
    }
  }
  return kept;
}

/**
 * The configured Claude arguments for a chat launch, with the permission mode that the chat chose.
 *
 * @remarks The configured arguments of the card sessions usually hold a bypass, and a chat can run in a
 * real checkout. "ask" pins the manual mode on the command line, because a command line mode wins over a
 * `defaultMode` in the settings of the folder.
 */
export function chatClaudeArgs(
  configured: readonly string[],
  mode: ChatPermissionMode,
): string[] {
  if (mode === "skip") {
    return [...withoutFlags(configured, PERMISSION_FLAGS), DEFAULT_CLAUDE_ARGS];
  }
  return [
    ...withoutFlags(configured, ASK_DROPPED_FLAGS),
    PERMISSION_MODE_FLAG,
    ASK_MODE,
  ];
}
