import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type Card,
  type Session,
} from "../../../shared/types.js";
import { CLAUDE_HOME_DIR } from "../../shared/config/index.js";
import { accountDir } from "./claude-accounts.js";
import { rootOf } from "./supervisor-record.js";

/** The Claude config folder of the account a session runs on. */
export function configDirOf(session: Pick<Session, "claudeAccountId">): string {
  const account = session.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT_ID;
  if (account !== DEFAULT_CLAUDE_ACCOUNT_ID) {
    try {
      return accountDir(account);
    } catch {}
  }
  return CLAUDE_HOME_DIR;
}

/** Find the transcript file of one session from its stored path, Claude session id and cwd. */
export function sessionTranscriptPath(
  card: Card,
  session: Session,
): Promise<string | null> {
  return getProvider(DEFAULT_PROVIDER_ID).history.resolvePath({
    stored: session.transcriptPath,
    configDir: configDirOf(session),
    cwd: rootOf(card, session),
    claudeSessionId: session.claudeSessionId,
  });
}
