import {
  homeIdentity,
  registryDisplayNames,
} from "../../modules/accounts/index.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type AccountSessionEntry,
  type Card,
  type ChainView,
  type Session,
  type SwitchableSession,
} from "../../../shared/types.js";
import { getClaudeAccountsSettings } from "../../shared/config/index.js";
import { continueActionFor } from "../domain/limit-surface.js";
import {
  waitForRenewal,
  beginLoginChange,
  logoutAccount,
  canonicalAccountId,
  isExternalAccountDir,
  getActiveAccountId,
  getManagedDefaultId,
  readRegistry,
  removeAccount,
} from "./claude-accounts.js";
import { readChainState } from "./account-chain-state.js";
import { forgetChainAccount } from "./account-chain.js";
import { forgetUsage, getUsage } from "./claude-usage.js";
import { streamTools } from "./cleanup.js";
import { chatStreamSessions } from "./session-account-apply.js";
import { chatTurnState, switchesWithCard } from "./session-account-plan.js";
import { streamAccountId, streamOwnsLogin } from "./stream-session.js";
import { terminalMoveActive } from "./supervisor-record.js";
import { liveTurnState } from "./session-turn.js";
import { SHELL_SESSION_ENV } from "./steps.js";
import {
  sessionEnvHas,
  paneTerminal,
  hasSession,
} from "../../shared/tmux/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { readReviewSessions } from "../../store/review.store.js";
import { ALL_BOARDS } from "../../../shared/board-key.js";

export async function hasLiveClaudeSession(id: string): Promise<boolean> {
  if (streamOwnsLogin(id)) return true;
  for (const { session } of store.sessionsWithTmux(ALL_BOARDS)) {
    const pending =
      terminalMoveActive(session) &&
      canonicalAccountId(session.terminalMove?.accountId) === id;
    if (!pending && canonicalAccountId(session.claudeAccountId) !== id)
      continue;
    const target = `=${session.tmuxSession}`;
    if (!(await hasSession(target))) continue;
    if (pending) return true;
    if (!(await sessionEnvHas(target, SHELL_SESSION_ENV))) return true;
    const terminal = await paneTerminal(`${target}:`);
    if (terminal === null || terminal.pgid !== terminal.tpgid) return true;
  }
  return streamOwnsLogin(id);
}

export async function readChainView(): Promise<ChainView> {
  const chain = await readChainState();
  return {
    settings: getClaudeAccountsSettings(),
    exhausted: chain.exhausted,
    history: [...chain.moves].reverse(),
    inUseSince: chain.inUseSince,
  };
}

export async function listAccountSessions(): Promise<AccountSessionEntry[]> {
  const activeId = getActiveAccountId();
  const live: { card: Card; session: Session }[] = [
    ...store.sessionsWithTmux(ALL_BOARDS),
    ...chatStreamSessions(),
  ];
  return Promise.all(
    live.map(async ({ card, session }) => {
      const accountId = canonicalAccountId(session.claudeAccountId);
      const turn =
        session.tmuxSession == null
          ? chatTurnState(session.state, streamTools.busy(session.id))
          : await liveTurnState(card.id, session.id, session.tmuxSession);
      const continueAction =
        turn === "limit" && accountId !== activeId
          ? continueActionFor(getUsage(activeId))
          : undefined;
      return {
        cardId: card.id,
        sessionId: session.id,
        cardTitle: card.title,
        accountId,
        turn,
        stale: session.claudeAccountStale === true,
        pinned: session.accountPinned === true,
        ...(session.pendingClaudeAccountId !== undefined
          ? { pendingAccountId: session.pendingClaudeAccountId }
          : {}),
        ...(continueAction !== undefined ? { continueAction } : {}),
      };
    }),
  );
}

/**
 * List the account and the turn of every session that a header account switch can move.
 *
 * @remarks A session of a Done card counts only while its process is live, as in `switchesWithCard`. A released, lost or legacy card session never moves, and the shell marker is absent on a lost session too, so one read covers both. A chat or a review moves only when it has its own account, as in `applyChatAccountChoice` and `applyReviewAccountChoice`.
 */
export async function listSwitchableSessions(
  listed: readonly AccountSessionEntry[],
): Promise<SwitchableSession[]> {
  const movable = await Promise.all(
    listed.map(async ({ cardId, sessionId }) => {
      const card = store.getCard(cardId);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (card === undefined || session === undefined) return false;
      if (session.state === "released") return false;
      const shell =
        session.tmuxSession == null ||
        (await sessionEnvHas(`=${session.tmuxSession}`, SHELL_SESSION_ENV));
      const live =
        session.tmuxSession == null
          ? streamAccountId(session.id) !== undefined
          : shell;
      return shell && switchesWithCard(card, live);
    }),
  );
  const own = (key: string, accountId: string | undefined) =>
    accountId === undefined
      ? []
      : [
          {
            accountId: canonicalAccountId(accountId),
            turn: chatTurnState(undefined, streamTools.busy(key)),
          },
        ];
  return [
    ...listed
      .filter((_, i) => movable[i])
      .map(({ accountId, turn }) => ({ accountId, turn })),
    ...store.listChats().flatMap((c) => own(`chat:${c.id}`, c.pickedAccountId)),
    ...(await readReviewSessions())
      .filter((r) => r.runtime === "stream" && r.state === "live")
      .flatMap((r) => own(`review:${r.id}`, r.claudeAccountId)),
  ];
}

export async function managedDefaultOffered(): Promise<boolean> {
  if (getManagedDefaultId() !== undefined) return false;
  const home = await homeIdentity();
  if (!home.loggedIn) return false;
  return !(await readRegistry()).some(
    (a) =>
      a.email === home.email &&
      (!a.orgId || !home.orgId || a.orgId === home.orgId),
  );
}

/** Remove an added account. See docs/adr/account-folders.md. */
export async function removeAccountAndLogout(
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  const known = (await readRegistry()).some((a) => a.id === id);
  if (!known || isExternalAccountDir(id))
    return { ok: false, error: "not-found" };
  const name = (await registryDisplayNames()).get(id) ?? id;
  const releaseLogin = beginLoginChange(id);
  let result;
  try {
    await waitForRenewal(id);
    if (id === getManagedDefaultId()) {
      for (const card of store.listCards(ALL_BOARDS)) {
        for (const session of card.sessions ?? []) {
          if (session.claudeAccountId === id) {
            await store.setSessionAccount(
              card.id,
              session.id,
              DEFAULT_CLAUDE_ACCOUNT_ID,
            );
          }
        }
      }
    }
    await logoutAccount(id);
    result = await removeAccount(id);
  } finally {
    releaseLogin();
  }
  if (result.ok) {
    forgetUsage(id);
    const dropped = store
      .listCards(ALL_BOARDS)
      .flatMap((card) =>
        (card.sessions ?? [])
          .filter((s) => s.pendingClaudeAccountId === id)
          .map(() => card.id),
      );
    await store.clearPendingAccountsFor(id);
    for (const cardId of dropped) {
      await store.recordAccountEvent(
        "account_change_dropped",
        `Queued account change to ${name} dropped: the account was removed.`,
        cardId,
      );
    }
    await forgetChainAccount(id);
  }
  return result;
}
