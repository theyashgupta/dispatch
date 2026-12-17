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
      status: z.string().optional().catch(undefined),
    })
    .catch({}),
);

export type ListedSession = z.infer<typeof sessionListSchema>[number];

/**
 * Ask the Claude CLI for its entry of one conversation, or null when the list has none or fails.
 *
 * @remarks Each config dir has its own list. The home dir sets no variable, as a launch does. A
 * failure logs no output, because the list holds local paths.
 */
export async function readListedSession(
  claudeSessionId: string,
  configDir: string,
): Promise<ListedSession | null> {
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
    const list = sessionListSchema.parse(JSON.parse(stdout));
    return list.find((entry) => entry.sessionId === claudeSessionId) ?? null;
  } catch {
    console.warn("[card-status] session list read failed, column kept");
    return null;
  }
}
