import type { ChatPermissionMode } from "../../../../shared/chats.js";
import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";

/**
 * The configured Claude arguments for a chat launch: without the skip-permissions flag in "ask" mode, with it in "skip" mode.
 *
 * @remarks The configured arguments of the card sessions usually hold the flag, and a chat can run in a real checkout, so "ask" removes it.
 */
export function chatClaudeArgs(
  configured: readonly string[],
  mode: ChatPermissionMode,
): string[] {
  const kept = configured.filter((arg) => arg !== DEFAULT_CLAUDE_ARGS);
  return mode === "skip" ? [...kept, DEFAULT_CLAUDE_ARGS] : kept;
}
