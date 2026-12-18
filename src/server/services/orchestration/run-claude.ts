import { activeSessionParked } from "../../../shared/session-park.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  resumeParkedSession,
  runInShell,
  type RunClaudeOutcome,
} from "./resume-session.js";

export type { RunClaudeOutcome };

/**
 * Relaunch claude inside a card's live shell session: the Run Claude button, and the same
 * command the person could type by hand with the right flags.
 *
 * @remarks Wait mode requires a saved conversation and leaves the parked state in place
 * until the caller receives the readiness result.
 * @remarks Refuses with `busy` unless the pane's root shell owns the foreground, no start or
 * relaunch of the same card is in flight and the card is not paused, because two overlapping
 * `send-keys -l` interleave on one shell line; refuses with `legacy` for a session created by an older build, whose pane root
 * is claude itself and would receive the line as prompt input. Resumes the conversation the hooks channel recorded (`--resume <id>`) and
 * otherwise starts a new one: `--continue` was measured to refuse even with a transcript on
 * disk for the cwd. A recorded id Claude refuses ("No conversation found", a session killed
 * before its transcript was flushed) is dropped, so the next click starts fresh instead of
 * failing forever. The built env is deliberately unused, since the shell already holds the
 * hook token. A failed move can leave the shell on a different account, so every relaunch
 * restores the recorded account first. The recorded turn state is dropped,
 * because an interrupted turn sends no Stop hook. A missing session workspace folder
 * refuses with `workspace-missing` and moves the card to Needs input, because tmux would start
 * the pane in the home folder.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function runClaude(
  cardId: string,
  options?: { wait: boolean },
): Promise<RunClaudeOutcome> {
  const card = store.getCard(cardId);
  if (!card?.activeSessionId) return "no-session";
  const wait = options?.wait === true;
  if (wait || !activeSessionParked(card)) {
    const result = await runInShell(card, wait);
    if (result !== "parked") return result;
  }
  await resumeParkedSession(card.id);
  return "launched";
}
