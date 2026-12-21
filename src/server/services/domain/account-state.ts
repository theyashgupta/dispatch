import type {
  ChainAccountEntry,
  ClaudeUsageSnapshot,
  ClaudeUsageWindow,
} from "../../../shared/types.js";
import {
  limitSourceOf,
  type LimitSource,
} from "../../../shared/usage-thresholds.js";
import type { LimitOf } from "./usage-poll-plan.js";

export interface AccountSignals {
  limit?: { resetAt: string | null };
  loggedIn?: boolean | null;
}

export type DerivedAccountState = Pick<
  ChainAccountEntry,
  "state" | "limitedUntil" | "limitSource"
>;

export const NEEDS_LOGIN_READS = 2;

const NEAR_LIMIT_PERCENT = 80;
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SURFACE_TIME =
  /continu(?:e|ing) automatically at (\d{1,2})(?::(\d{2}))?\s*([ap]m)/gi;

/**
 * Tell whether a read failed to use the token, so the folder login decides the account state.
 */
export function isTokenReadFailed(usage: ClaudeUsageSnapshot): boolean {
  return usage.status === "stale" || usage.status === "unavailable";
}

/**
 * Tell whether a registry account holds the same login as the home `~/.claude` login.
 *
 * @remarks The emails must match and both organisation ids must be non-empty and equal. A missing id on either side is not a match, since a wrong shadow hides a live account from the chain.
 */
export function isShadowOfHome(
  record: { email: string; orgId: string },
  home: { email: string; orgId: string } | undefined,
): boolean {
  if (home === undefined || home.email === "" || home.orgId === "") {
    return false;
  }
  return record.email === home.email && record.orgId === home.orgId;
}

/** Pick the stored chain state of one account. See docs/adr/account-limits.md. */
export function chainStateOf(input: {
  shadowed: boolean;
  needsLogin: boolean;
  held: boolean;
  heldUntil: string | null;
  heldSource?: LimitSource;
  derived: DerivedAccountState;
}): DerivedAccountState {
  if (input.shadowed) return { state: "shadowed-by-home", limitedUntil: null };
  if (input.needsLogin) return { state: "needs-login", limitedUntil: null };
  if (input.held) {
    return {
      state: "limited",
      limitedUntil: input.heldUntil,
      ...(input.heldSource ? { limitSource: input.heldSource } : {}),
    };
  }
  return input.derived;
}

/** Count consecutive reads whose token the server rejected. See docs/adr/account-limits.md. */
export function nextRejectedReads(
  prior: number | undefined,
  usage: ClaudeUsageSnapshot,
): number {
  if (usage.error === "token-rejected") return (prior ?? 0) + 1;
  return usage.status === "ok" || usage.error === "token-expired"
    ? 0
    : (prior ?? 0);
}

/**
 * Read the reset time a limit surface prints, as the next such local clock time after `now`.
 *
 * @remarks The CLI prints only a local clock time such as `10:40am`, so a time at or before `now`
 * means the same time tomorrow. The last match wins because the newest surface is lowest in the
 * pane. `shortly` or no surface gives `null`.
 */
export function parseSurfaceResetAt(pane: string, now: Date): string | null {
  const match = [...pane.matchAll(SURFACE_TIME)].at(-1);
  if (!match) return null;
  const hour12 = Number(match[1]);
  const minute = Number(match[2] ?? "0");
  if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const hour = (hour12 % 12) + (match[3].toLowerCase() === "pm" ? 12 : 0);
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= now.getTime()) at.setTime(at.getTime() + DAY_MS);
  return at.toISOString();
}

/**
 * Tell whether a limit surface on screen belongs to a reset that has already passed.
 *
 * @remarks The CLI leaves the surface on screen after its reset, and its clock time then parses as
 * tomorrow. The surface is stale when that time passed within the last 5 hours and a good read
 * taken after it shows every bucket below its limit percent.
 */
export function isStaleSurface(
  pane: string,
  usage: ClaudeUsageSnapshot,
  limitOf: LimitOf,
  now: Date,
): boolean {
  const next = parseSurfaceResetAt(pane, now);
  if (next === null || usage.fetchedAt === null) return false;
  const passed = Date.parse(next) - DAY_MS;
  if (now.getTime() - passed > FIVE_HOURS_MS) return false;
  if (Date.parse(usage.fetchedAt) <= passed) return false;
  const windows = usableWindows(usage);
  return (
    windows.length > 0 && windows.every((w) => w.percent < limitOf(w.kind))
  );
}

/** Return the windows of the last good read. See docs/adr/account-limits.md. */
function usableWindows(usage: ClaudeUsageSnapshot): ClaudeUsageWindow[] {
  if (usage.status === "stale" || usage.fetchedAt === null) return [];
  return usage.windows;
}

function latest(times: (string | null)[]): string | null {
  const valid = times.filter((t): t is string => t !== null);
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

/** Derive the chain state of one account. See docs/adr/account-limits.md. */
export function deriveAccountState(
  usage: ClaudeUsageSnapshot,
  signals: AccountSignals,
  limitOf: LimitOf,
  now: Date,
): DerivedAccountState {
  if (signals.loggedIn === false && isTokenReadFailed(usage)) {
    return { state: "login-expired", limitedUntil: null };
  }
  const windows = usableWindows(usage);
  const full = windows.filter(
    (w) =>
      w.percent >= limitOf(w.kind) &&
      (w.resetsAt === null || Date.parse(w.resetsAt) > now.getTime()),
  );
  if (full.length > 0 || signals.limit) {
    const limitedUntil =
      latest(full.map((w) => w.resetsAt)) ??
      signals.limit?.resetAt ??
      windows.find((w) => w.kind === "session")?.resetsAt ??
      new Date(now.getTime() + FIVE_HOURS_MS).toISOString();
    return {
      state: "limited",
      limitedUntil,
      limitSource: limitSourceOf(full, signals.limit !== undefined),
    };
  }
  if (windows.length === 0) return { state: "unknown", limitedUntil: null };
  const near = windows.some((w) => w.percent >= NEAR_LIMIT_PERCENT);
  return { state: near ? "near-limit" : "available", limitedUntil: null };
}

/** Tell whether a snapshot shows a new usage period. See docs/adr/account-limits.md. */
export function showsNewPeriod(
  usage: ClaudeUsageSnapshot,
  prior: { fetchedAt?: string | null; limitedUntil: string | null },
  limitOf: LimitOf,
): boolean {
  if (
    usage.status === "stale" ||
    usage.fetchedAt === null ||
    usage.windows.length === 0
  ) {
    return false;
  }
  const priorFetched =
    prior.fetchedAt == null ? null : Date.parse(prior.fetchedAt);
  if (priorFetched !== null && !(Date.parse(usage.fetchedAt) > priorFetched)) {
    return false;
  }
  if (usage.windows.some((w) => w.percent >= limitOf(w.kind))) return false;
  const limitedUntil =
    prior.limitedUntil === null ? NaN : Date.parse(prior.limitedUntil);
  const startedAfterRead =
    priorFetched !== null &&
    usage.windows.some(
      (w) => w.periodStart !== null && Date.parse(w.periodStart) > priorFetched,
    );
  const resetMoved = !usage.windows.some(
    (w) => w.resetsAt !== null && Date.parse(w.resetsAt) === limitedUntil,
  );
  return startedAfterRead || resetMoved;
}

export function expireLimit(
  entry: DerivedAccountState,
  now: Date,
): DerivedAccountState {
  if (
    entry.state === "limited" &&
    entry.limitedUntil !== null &&
    Date.parse(entry.limitedUntil) <= now.getTime()
  ) {
    return { state: "unknown", limitedUntil: null };
  }
  return entry;
}
