import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { getHistory } from "../../modules/providers/index.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type Card,
  type Session,
} from "../../../shared/types.js";
import { CLAUDE_HOME_DIR } from "../../shared/config/index.js";
import { accountDir } from "./claude-accounts.js";
import { rootOf } from "./supervisor-record.js";

export function configDirOf(session: Pick<Session, "claudeAccountId">): string {
  const account = session.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT_ID;
  if (account !== DEFAULT_CLAUDE_ACCOUNT_ID) {
    try {
      return accountDir(account);
    } catch {}
  }
  return CLAUDE_HOME_DIR;
}

export function sessionTranscriptPath(
  card: Card,
  session: Session,
): Promise<string | null> {
  return getHistory(sessionProvider(session)).resolvePath({
    stored: session.transcriptPath,
    configDir: sessionProvider(session) === "codex" ? "" : configDirOf(session),
    cwd: rootOf(card, session),
    claudeSessionId: agentSessionId(session),
  });
}
