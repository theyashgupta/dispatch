import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTestProcess } from "../../shared/test-process.js";

/**
 * Tests can replace HOME, so check the account home before accepting an override.
 *
 * @remarks The throwaway folder is named by the pid and deleted at exit, before the OS can give
 * the same pid to a later test.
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
