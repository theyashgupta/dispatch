import { z } from "zod";
import { NO_SESSION_PROVIDER_ID, getProvider } from "../providers/index.js";
import { CLAUDE_HOME_DIR } from "../../shared/config/index.js";
import {
  accountDir,
  readRegistry,
  checkRenewal,
} from "../../services/orchestration/claude-accounts.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../shared/types.js";
import { run } from "../../shared/exec/index.js";

const LIST_TIMEOUT_MS = 5_000;
const KILL_GRACE_MS = 1_000;

const sessionListSchema = z.array(
  z
    .object({
      sessionId: z.string().optional().catch(undefined),
      pid: z.number().optional().catch(undefined),
      waitingFor: z.string().optional().catch(undefined),
      status: z.string().optional().catch(undefined),
    })
    .catch({}),
);

export type ListedSession = z.infer<typeof sessionListSchema>[number];

/**
 * Ask the Claude CLI for the list of running conversations, or null when the read fails.
 *
 * @remarks Each config dir has its own list. The home dir sets no variable, as a launch does. A failure logs no output, because the list holds local paths.
 */
export async function readSessionList(
  configDir: string,
): Promise<ListedSession[] | null> {
  try {
    const id =
      configDir === CLAUDE_HOME_DIR
        ? DEFAULT_CLAUDE_ACCOUNT_ID
        : (await readRegistry()).find((a) => accountDir(a.id) === configDir)
            ?.id;
    if (id !== undefined && !(await checkRenewal(id))) return null;
    const { stdout } = await run(
      await getProvider(NO_SESSION_PROVIDER_ID).detect(),
      ["agents", "--json"],
      {
        timeout: LIST_TIMEOUT_MS,
        killEscalationMs: KILL_GRACE_MS,
        env: {
          CLAUDE_CONFIG_DIR:
            configDir === CLAUDE_HOME_DIR ? undefined : configDir,
        },
      },
    );
    return sessionListSchema.parse(JSON.parse(stdout));
  } catch {
    console.warn("[card-status] session list read failed, column kept");
    return null;
  }
}

export async function readListedSession(
  claudeSessionId: string,
  configDir: string,
): Promise<ListedSession | null> {
  const list = await readSessionList(configDir);
  return list?.find((entry) => entry.sessionId === claudeSessionId) ?? null;
}
