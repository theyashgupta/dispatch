import fs from "node:fs";
import type { ClaudeIdentity } from "../../shared/claude/index.js";
import { maskStoredEmails } from "../../../shared/account-name.js";
import { expireLimit } from "../../services/domain/account-state.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type ActivityEvent,
  type ClaudeAccountIdentity,
  type ClaudeAccountSummary,
} from "../../../shared/types.js";
import {
  DEFAULT_PROVIDER_ID,
  type lookupProvider,
  type ProviderAccount,
} from "../providers/index.js";
import * as claude from "../../services/orchestration/claude-accounts.js";
import { readChainState } from "../../services/orchestration/account-chain-state.js";
import {
  getUsage,
  refreshUsageManually,
  usageBuckets,
} from "../../services/orchestration/claude-usage.js";

interface AccountEntry<T extends { id: string }> {
  provider: ReturnType<typeof lookupProvider>["id"];
  account: T & Pick<ProviderAccount, "orgId" | "orgName">;
}

export async function listAccounts(): Promise<
  AccountEntry<ClaudeAccountSummary>[]
> {
  return (await claudeSummaries()).map((account) => ({
    provider: DEFAULT_PROVIDER_ID,
    account,
  }));
}

export async function listAccountSummaries(): Promise<ClaudeAccountSummary[]> {
  return (await listAccounts())
    .filter((entry) => entry.provider === DEFAULT_PROVIDER_ID)
    .map((entry) => entry.account);
}

export function isAccountId(raw: unknown): raw is string {
  return claude.isAccountId(raw);
}

export function refreshAccountUsage(id: string) {
  return refreshUsageManually(id);
}

export function getActiveAccountId() {
  return claude.getActiveAccountId();
}

export function setActiveAccount(id: string) {
  return claude.setActiveAccount(id);
}

export function setChainOrder(order: readonly string[]) {
  return claude.setChainOrder(order);
}

export function setAccountLabel(id: string, label: string | undefined) {
  return claude.setAccountLabel(id, label);
}

export function accountLabel(id: string) {
  return claude.accountLabel(id);
}

export function registryDisplayNames() {
  return claude.registryDisplayNames();
}

const IDENTITY_TTL_MS = 5 * 60 * 1000;

let homeIdentityCache: { at: number; identity: ClaudeIdentity } | null = null;

let homeRefresh: Promise<ClaudeIdentity> | undefined;

/** Serve the last known identity while a slow status check refreshes it. */
export async function homeIdentity(): Promise<ClaudeIdentity> {
  const cached = homeIdentityCache;
  if (cached && Date.now() - cached.at < IDENTITY_TTL_MS)
    return cached.identity;
  if (!homeRefresh) {
    homeRefresh = claude
      .accountIdentity()
      .then((identity) => {
        if (homeIdentityCache === cached) cacheHomeIdentity(identity);
        return homeIdentityCache?.identity ?? identity;
      })
      .finally(() => {
        homeRefresh = undefined;
      });
    if (cached) void homeRefresh.catch(() => undefined);
  }
  return cached?.identity ?? homeRefresh;
}

export function cacheHomeIdentity(identity: ClaudeIdentity): void {
  if (identity.loggedIn === null) return;
  homeIdentityCache = { at: Date.now(), identity };
}

/**
 * Replace the emails in stored account rows with account names.
 *
 * @remarks It reads the cached home identity and never spawns the CLI, so a cold cache masks the home email instead of naming it. A failed registry read also falls back to the mask.
 */
export async function maskStoredAccountRows(
  events: ActivityEvent[],
): Promise<ActivityEvent[]> {
  if (!events.some(isStoredAccountRow)) return events;
  const home = homeIdentityCache?.identity;
  const names = await claude
    .registryEmailNames(home?.loggedIn === true ? home.email : undefined)
    .catch(() => new Map<string, string>());
  return events.map((event) =>
    isStoredAccountRow(event)
      ? { ...event, reason: maskStoredEmails(event.reason, names) }
      : event,
  );
}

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
  return claude.listAccountIdentities(await homeIdentity());
}

async function claudeSummaries(): Promise<ClaudeAccountSummary[]> {
  const [accounts, order, chain] = await Promise.all([
    homeIdentity().then(claude.listAccounts),
    claude.readChainOrder(),
    readChainState(),
  ]);
  const activeId = getActiveAccountId();
  const renewals = await Promise.all(
    accounts.map((a) => claude.renewalState(a.id)),
  );
  const hasFolder = await Promise.all(
    accounts.map((a) =>
      a.id === DEFAULT_CLAUDE_ACCOUNT_ID
        ? Promise.resolve(true)
        : fs.promises.access(claude.accountDir(a.id)).then(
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
        ...(renewals[i] ? { renewal: renewals[i] } : {}),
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
 * @remarks It reads the same chain state file as the account listing, so the page and the guard agree. The canonical id makes `default` resolve to the managed default.
 */
export async function manualSwitchRefusal(
  id: string,
): Promise<"account-needs-login" | "account-shadowed-by-home" | null> {
  const state = (await readChainState()).accounts[claude.canonicalAccountId(id)]
    ?.state;
  if (state === "needs-login" || state === "login-expired")
    return "account-needs-login";
  if (state === "shadowed-by-home") return "account-shadowed-by-home";
  return null;
}
