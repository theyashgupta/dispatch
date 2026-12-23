import { stopCodexProbe } from "../modules/providers/index.js";
import { stopAskRuns } from "../modules/ask/index.js";
import { stopGranolaRound } from "../modules/meetings/index.js";
import { stopAllStreams } from "../services/orchestration/stream-session.js";
import { stopOwnedChildren } from "../shared/exec/index.js";

export const SHUTDOWN_LIMIT_MS = 8_000;

/**
 * Stop each child the server owns and resolve when they are gone, or at the limit.
 *
 * @remarks The limit sits above the longest kill escalation (5 s), so a child that ignores SIGTERM is SIGKILLed before the server exits.
 */
export async function stopChildren(): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.allSettled([
        stopCodexProbe(),
        stopAskRuns(),
        stopGranolaRound(),
        stopAllStreams(),
        stopOwnedChildren(),
      ]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, SHUTDOWN_LIMIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
