import { z } from "zod";
import { claudeBinaryPath } from "../../shared/claude/index.js";
import { CLAUDE_HOME_DIR } from "../../shared/config/index.js";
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
 * @remarks Each config dir has its own list. The home dir sets no variable, as a launch does. A
 * failure logs no output, because the list holds local paths. An empty array means nobody is listed.
 */
export async function readSessionList(
  configDir: string,
): Promise<ListedSession[] | null> {
  try {
    const { stdout } = await run(
      await claudeBinaryPath(),
      ["agents", "--json"],
      {
        timeout: LIST_TIMEOUT_MS,
        killEscalationMs: KILL_GRACE_MS,
        ...(configDir === CLAUDE_HOME_DIR
          ? {}
          : { env: { CLAUDE_CONFIG_DIR: configDir } }),
      },
    );
    return sessionListSchema.parse(JSON.parse(stdout));
  } catch {
    console.warn("[card-status] session list read failed, column kept");
    return null;
  }
}

/** Ask the Claude CLI for its entry of one conversation, or null when the list has none or fails. */
export async function readListedSession(
  claudeSessionId: string,
  configDir: string,
): Promise<ListedSession | null> {
  const list = await readSessionList(configDir);
  return list?.find((entry) => entry.sessionId === claudeSessionId) ?? null;
}
