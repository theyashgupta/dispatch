import type { EnvPresence } from "../../../shared/types.js";
import { setPushoverMissing } from "./data/index.js";
import {
  PUSHOVER_NAMES,
  missingPushover,
  pushoverStartLine,
  type PushoverName,
} from "./utils/index.js";
import { envVaultPresence } from "../vault/index.js";

/**
 * Read the Pushover presence states and tell the store which names are empty.
 *
 * @remarks It makes no network call and never holds a value, only presence states.
 */
export async function checkPushover(
  read: () => Promise<Record<PushoverName, EnvPresence>> = () =>
    envVaultPresence(PUSHOVER_NAMES),
): Promise<PushoverName[]> {
  const missing = missingPushover(await read());
  setPushoverMissing(missing);
  return missing;
}

/**
 * The timer is unref'd so it never holds the process open.
 *
 * @remarks Only the start check logs. A later check updates the store and stays silent.
 */
export async function startPushoverWatch(
  read?: () => Promise<Record<PushoverName, EnvPresence>>,
): Promise<void> {
  const line = pushoverStartLine(await checkPushover(read));
  if (line !== null) console.warn(line);
  setInterval(() => {
    void checkPushover(read).catch((err: unknown) =>
      console.error(
        `[notify] pushover check failed: ${(err as Error).message}`,
      ),
    );
  }, 60_000).unref();
}
