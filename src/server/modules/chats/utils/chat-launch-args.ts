import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";

const PERMISSION_MODE_FLAG = "--permission-mode";
const ASK_MODE = "manual";
const PERMISSION_FLAGS = new Set([DEFAULT_CLAUDE_ARGS, PERMISSION_MODE_FLAG]);
const OPTIONAL_BYPASS = "--allow-dangerously-skip-permissions";
const RESTRICTED_FLAGS = new Set([
  OPTIONAL_BYPASS,
  ...PERMISSION_FLAGS,
  "--allowedTools",
  "--allowed-tools",
]);

function withoutFlags(
  args: readonly string[],
  names: ReadonlySet<string>,
): string[] {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const name = arg.split("=", 1)[0];
    if (!names.has(name)) {
      kept.push(arg);
      continue;
    }
    if (
      arg.includes("=") ||
      name === DEFAULT_CLAUDE_ARGS ||
      name === OPTIONAL_BYPASS
    )
      continue;
    while (!(args[i + 1] ?? "-").startsWith("-")) {
      i += 1;
      if (name === PERMISSION_MODE_FLAG) break;
    }
  }
  return kept;
}

/**
 * The configured Claude arguments for a chat launch, with the permission mode that the chat chose.
 *
 * @remarks The configured arguments of the card sessions usually hold a bypass, and a chat can run in a real checkout. "ask" pins the manual mode on the command line, because a command line mode wins over a `defaultMode` in the settings of the folder.
 */
export function chatClaudeArgs(
  configured: readonly string[],
  mode: unknown,
): string[] {
  if (mode === "skip") {
    return [...withoutFlags(configured, PERMISSION_FLAGS), DEFAULT_CLAUDE_ARGS];
  }
  return [
    ...withoutFlags(configured, RESTRICTED_FLAGS),
    PERMISSION_MODE_FLAG,
    mode === "acceptEdits" || mode === "auto" ? mode : ASK_MODE,
  ];
}
