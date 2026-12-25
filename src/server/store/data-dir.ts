import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTestProcess } from "../../shared/test-process.js";

/**
 * Resolve the Dispatch data directory once for every layer: `DISPATCH_DIR` when set, else a throwaway folder in a test process, else `~/.dispatch`.
 *
 * @remarks The throwaway folder is named by the pid and deleted at exit, before the OS can give
 * the same pid to a later test.
 */
function resolveDispatchDir(): string {
  const override = process.env.DISPATCH_DIR;
  if (override && override.trim() !== "") return path.resolve(override);
  if (isTestProcess()) {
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
