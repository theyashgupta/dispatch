import type { ChatPermissionMode } from "../../../../shared/chats.js";
import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";

const PERMISSION_MODE_FLAG = "--permission-mode";

/**
 * The configured Claude arguments for a chat launch: "ask" drops every permission bypass, "skip" adds the skip-permissions flag.
 *
 * @remarks The configured arguments of the card sessions usually hold a bypass, and a chat can run in a real checkout, so "ask" removes the skip flag and a configured permission mode with its value.
 */
export function chatClaudeArgs(
  configured: readonly string[],
  mode: ChatPermissionMode,
): string[] {
  const kept = configured.filter((arg) => arg !== DEFAULT_CLAUDE_ARGS);
  if (mode === "skip") return [...kept, DEFAULT_CLAUDE_ARGS];
  return kept.filter(
    (arg, i) =>
      arg !== PERMISSION_MODE_FLAG &&
      !arg.startsWith(`${PERMISSION_MODE_FLAG}=`) &&
      kept[i - 1] !== PERMISSION_MODE_FLAG,
  );
}
