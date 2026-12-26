import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTestProcess } from "../../shared/test-process.js";

/**
 * Resolve the Dispatch data directory once for every layer: `DISPATCH_DIR` when set, else a throwaway folder in a test process, else `~/.dispatch`.
 *
 * @remarks Tests can replace HOME, so guard the account’s default folder using `os.userInfo()`.
 * Delete the throwaway folder at exit before the OS can reuse the pid.
 */
function resolveDispatchDir(): string {
  const override = process.env.DISPATCH_DIR;
  const testing = isTestProcess();
  if (override && override.trim() !== "") {
    const dir = path.resolve(override);
    if (!testing || dir !== path.join(os.userInfo().homedir, ".dispatch"))
      return dir;
  }
  if (testing) {
    const dir = path.join(os.tmpdir(), `dispatch-unisolated-${process.pid}`);
    process.once("exit", () =>
      fs.rmSync(dir, { recursive: true, force: true }),
    );
    return dir;
  }
  return path.join(os.homedir(), ".dispatch");
}

export const DISPATCH_DATA_DIR = resolveDispatchDir();

export const DISPATCH_INSTANCE_ID = createHash("sha256")
  .update(DISPATCH_DATA_DIR)
  .digest("hex")
  .slice(0, 12);
