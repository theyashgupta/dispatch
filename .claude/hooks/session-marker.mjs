import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SAFE = /^[\w.-]+$/;

/**
 * Write the marker of one key for one session, and tell if this call wrote it.
 *
 * @remarks
 * The `wx` flag makes the test and the write one step, so two hook runs at the same time cannot both see a first time. Any failure returns false, because a hook fails open. `DISPATCH_HOOK_MARKER_DIR` lets `check-hooks` use a scratch folder.
 */
export function firstTime(sessionId, key) {
  if (!SAFE.test(String(sessionId)) || !SAFE.test(key)) return false;
  try {
    const dir = join(
      process.env.DISPATCH_HOOK_MARKER_DIR ||
        join(tmpdir(), "dispatch-hook-markers"),
      sessionId,
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, key), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
