import fs from "node:fs";
import { maskStoredEmails } from "../../../shared/account-name.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type AccountSessionEntry,
  type ActivityEvent,
  type Card,
  type ChainView,
  type ClaudeAccountIdentity,
  type ClaudeAccountSummary,
  type Session,
  type SwitchableSession,
} from "../../../shared/types.js";
import {
  DEFAULT_PROVIDER_ID,
  getProvider,
  type ProviderAccount,
} from "../../modules/providers/index.js";
import { logoutClaudeConfigDir } from "../../shared/claude/index.js";
import { getClaudeAccountsSettings } from "../../shared/config/index.js";
import { continueActionFor } from "../domain/limit-surface.js";
import {
  accountDir,
  canonicalAccountId,
  isExternalAccountDir,
  getActiveAccountId,
  getManagedDefaultId,
  listAccountIdentities,
  listAccounts,
  readChainOrder,
  readRegistry,
  registryDisplayNames,
  registryEmailNames,
  removeAccount,
} from "./claude-accounts.js";
import { expireLimit } from "../domain/account-state.js";
import { readChainState } from "./account-chain-state.js";
import { forgetChainAccount } from "./account-chain.js";
import { forgetUsage, getUsage, usageBuckets } from "./claude-usage.js";
import { streamTools } from "./cleanup.js";
import { chatStreamSessions } from "./session-account-apply.js";
import { chatTurnState, switchesWithCard } from "./session-account-plan.js";
import { streamAccountId } from "./stream-session.js";
import { liveTurnState } from "./session-turn.js";
import { SHELL_SESSION_ENV } from "./steps.js";
import { sessionEnvHas } from "../../shared/tmux/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { readReviewSessions } from "../../store/review.store.js";
import { ALL_BOARDS } from "../../../shared/board-key.js";

const IDENTITY_TTL_MS = 5 * 60 * 1000;

let homeIdentityCache: { at: number; identity: ProviderAccount } | null = null;

/**
 * The home login's identity, cached for five minutes because every read spawns the CLI.
 */
export async function homeIdentity(): Promise<ProviderAccount> {
  if (
    homeIdentityCache &&
    Date.now() - homeIdentityCache.at < IDENTITY_TTL_MS
  ) {
    return homeIdentityCache.identity;
  }
  const identity = await getProvider(DEFAULT_PROVIDER_ID).account();
  homeIdentityCache = { at: Date.now(), identity };
  return identity;
}

/**
 * Replace the cached home identity with a fresh read, so the next listing shows it at once.
 */
export function cacheHomeIdentity(identity: ProviderAccount): void {
  homeIdentityCache = { at: Date.now(), identity };
}

/**
 * Replace the emails in stored account rows with account names, for rows written before names.
 *
 * @remarks It reads the cached home identity and never spawns the CLI, so a cold cache masks the
 * home email instead of naming it. A failed registry read also falls back to the mask.
 */
export async function maskStoredAccountRows(
  events: ActivityEvent[],
): Promise<ActivityEvent[]> {
  if (!events.some(isStoredAccountRow)) return events;
  const home = homeIdentityCache?.identity;
  const names = await registryEmailNames(
    home?.loggedIn === true ? home.email : undefined,
  ).catch(() => new Map<string, string>());
  return events.map((event) =>
    isStoredAccountRow(event)
      ? { ...event, reason: maskStoredEmails(event.reason, names) }
      : event,
  );
}

/**
 * Tell an account row that holds text.
 */
function isStoredAccountRow(
  event: ActivityEvent,
): event is ActivityEvent & { reason: string } {
  return event.type.startsWith("account_") && event.reason !== null;
}

/**
 * The full email of each account, for the Settings, Accounts screen only.
 */
export async function listAccountIdentityRows(): Promise<
  ClaudeAccountIdentity[]
> {
  return listAccountIdentities(await homeIdentity());
}

/**
 * List every account in chain order with its usage snapshot and chain fields for `GET /accounts`.
 *
 * @remarks `state`, `buckets`, `limitedUntil` and a limited state's `limitSource` come from the
 * chain state file; an account the controller has not read yet is `unknown` with the buckets of its
 * usage snapshot. A stored `limited` state whose `limitedUntil` passed reads `unknown` with no
 * `limitedUntil` and no `limitSource`.
 */
export async function listAccountSummaries(): Promise<ClaudeAccountSummary[]> {
  const [accounts, order, chain] = await Promise.all([
    homeIdentity().then(listAccounts),
    readChainOrder(),
    readChainState(),
  ]);
  const activeId = getActiveAccountId();
  const hasFolder = await Promise.all(
    accounts.map((a) =>
      a.id === DEFAULT_CLAUDE_ACCOUNT_ID
        ? Promise.resolve(true)
        : fs.promises.access(accountDir(a.id)).then(
            () => true,
            () => false,
          ),
    ),
  );
  return accounts
    .map((a, i) => {
      const usage = getUsage(a.id);
      const entry = chain.accounts[a.id];
      const stored = expireLimit(
        {
          state: entry?.state ?? "unknown",
          limitedUntil: entry?.limitedUntil ?? null,
          ...(entry?.state === "limited" && entry.limitSource
            ? { limitSource: entry.limitSource }
            : {}),
        },
        new Date(),
      );
      const folderMissing = hasFolder[i] === false;
      return {
        ...a,
        usage,
        position: order.indexOf(a.id),
        ...stored,
        buckets: entry?.buckets ?? usageBuckets(usage),
        inUse: a.id === activeId,
        ...(folderMissing ? { folderMissing: true as const } : {}),
      } satisfies ClaudeAccountSummary;
    })
    .sort((a, b) => a.position - b.position);
}

/**
 * Return the code that refuses a manual switch to an account, or null when the switch may go ahead.
 *
 * @remarks
 * It reads the same chain state file as the account listing, so the page and the guard agree. The
 * canonical id makes `default` resolve to the managed default.
 */
export async function manualSwitchRefusal(
  id: string,
): Promise<"account-needs-login" | "account-shadowed-by-home" | null> {
  const state = (await readChainState()).accounts[canonicalAccountId(id)]
    ?.state;
  if (state === "needs-login") return "account-needs-login";
  if (state === "shadowed-by-home") return "account-shadowed-by-home";
  return null;
}

/**
 * Return the chain settings, exhausted record and history for `GET /api/accounts`, newest move first.
 */
export async function readChainView(): Promise<ChainView> {
  const chain = await readChainState();
  return {
    settings: getClaudeAccountsSettings(),
    exhausted: chain.exhausted,
    history: [...chain.moves].reverse(),
    inUseSince: chain.inUseSince,
  };
}

/**
 * List one entry per live session on every card.
 *
 * @remarks An entry carries the account, a fresh turn state, the stale flag, the queued account and
 * the continue action. A chat session with no terminal open is listed too; a terminal session with
 * no tmux session is lost and not listed. The continue action is offered only when the session runs
 * on another account than the active one and the active account has allowance.
 */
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
 * @remarks A session of a Done card counts only while its process is live, as in `switchesWithCard`.
 * A released, lost or legacy card session never moves; the shell marker is absent on a lost
 * session too, so one read covers both. A chat or a review moves only when it has its own account,
 * as in `applyChatAccountChoice` and `applyReviewAccountChoice`.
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

/**
 * True when Default can be offered a managed login: none exists and the home login is not held by a record.
 */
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

/**
 * Remove an added account with its dir, registry record, cached usage, queued moves and chain entry.
 *
 * @remarks The dir is signed out first so Claude Code deletes its own keychain item. Removing the
 * managed default first retags its sessions to `default`, which is the home login again.
 */
export async function removeAccountAndLogout(
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  const known = (await readRegistry()).some((a) => a.id === id);
  if (!known || isExternalAccountDir(id))
    return { ok: false, error: "not-found" };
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
  const name = (await registryDisplayNames()).get(id) ?? id;
  await logoutClaudeConfigDir(accountDir(id));
  const result = await removeAccount(id);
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
