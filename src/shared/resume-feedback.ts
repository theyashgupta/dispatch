import { RENEWAL_STUCK_CODE, RENEWAL_STUCK_MESSAGE } from "./account-chain.js";
import { memoryRefusalCopy, type ActionRefusal } from "./memory-refusal.js";

export const RESUME_WATCHDOG_MS = 30000;

/**
 * Pick the resume-failure copy shared by both Resume affordances.
 *
 * @remarks A 409 `memory-pressure` refusal wins over `resumeError` because it is the newest outcome of the
 * click. A 409 conflict gets its own message so the copy never claims the worktree is gone.
 */
export function resumeFailureCopy(
  resumeError: string | null | undefined,
  failure: ActionRefusal | null,
): string {
  if (failure?.error === RENEWAL_STUCK_CODE) return RENEWAL_STUCK_MESSAGE;
  if (failure?.status === 409 && failure.error === "memory-pressure") {
    return memoryRefusalCopy("resume", failure.reason);
  }
  if (resumeError != null) return resumeError;
  if (failure?.status === 409) {
    return "Resume was rejected. The session may already be starting. Wait a moment and try Resume again.";
  }
  return "Resume didn't go through. Try Resume again, or use Restart to begin a fresh session in the same branch.";
}
