import { randomUUID } from "node:crypto";
import type { ClaudeLoginView } from "../../../shared/types.js";
import { maskEmail } from "../../../shared/account-name.js";
import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import {
  spawnClaudeLogin,
  type LoginProcess,
} from "../../adapters/claude-login.js";
import {
  readDefaultIdentity,
  logoutAccount,
  waitForRenewal,
  beginLoginChange,
  adoptManagedDefault,
  accountIdentity,
  getManagedDefaultId,
  isExternalAccountDir,
  materializeConfigDir,
  readChainOrder,
  readRegistry,
  registryDisplayNames,
  removeConfigDir,
  upsertAccount,
  type ClaudeAccountRecord,
} from "./claude-accounts.js";
import { getUsage, refreshUsage, usageBuckets } from "./claude-usage.js";
import { boardRepository } from "../../store/board-repository.js";

const LOGIN_TIMEOUT_MS = 600_000;

type LoginFailure =
  | "code-rejected"
  | "access-denied"
  | "timeout"
  | "cli-failed"
  | "no-identity"
  | "duplicate"
  | "home-login"
  | "not-home-identity"
  | "save-failed"
  | "cancelled";

interface ActiveLogin {
  accountId: string;
  releaseLogin: () => void;
  isNew: boolean;
  managed: boolean;
  process: LoginProcess;
  timer: NodeJS.Timeout;
  finished: boolean;
  codeRejected: boolean;
  timedOut: boolean;
  cancelRequested: boolean;
}

let view: ClaudeLoginView = { state: "idle" };
let active: ActiveLogin | null = null;
let currentStart: symbol | null = null;
const managedAdoptedListeners: (() => Promise<void>)[] = [];

/**
 * Run `listener` after a login makes an account the managed Default.
 *
 * @remarks The account chain registers here, because it imports this module and cannot be imported back.
 */
export function onManagedDefaultAdopted(listener: () => Promise<void>): void {
  managedAdoptedListeners.push(listener);
}

/**
 * The login state for the wire.
 *
 * @remarks Never the pasted code, never CLI output beyond the url.
 */
export function getLoginView(): ClaudeLoginView {
  return view;
}

function inFlight(): boolean {
  return (
    view.state === "starting" ||
    view.state === "awaiting-code" ||
    view.state === "finishing"
  );
}

async function cleanupNewDir(login: ActiveLogin): Promise<void> {
  if (login.isNew) await removeConfigDir(login.accountId);
}

function recordFailure(reason: LoginFailure): Promise<void> {
  return boardRepository.recordAccountEvent("account_login_failed", reason);
}

async function fail(
  login: ActiveLogin,
  reason: LoginFailure,
  message: string,
): Promise<void> {
  await cleanupNewDir(login);
  view = { state: "error", message };
  await recordFailure(reason);
}

function exitFailure(
  login: ActiveLogin,
  accessDenied: boolean,
): [LoginFailure, string] {
  if (login.codeRejected) {
    return [
      "code-rejected",
      "Claude did not accept that code. Start again and paste the full code.",
    ];
  }
  if (accessDenied) {
    return ["access-denied", "Sign-in was denied on the Claude page."];
  }
  if (login.timedOut) {
    return [
      "timeout",
      "The sign-in took too long and was stopped. Start again.",
    ];
  }
  return ["cli-failed", "Claude login did not complete. Try again."];
}

function sameIdentity(
  a: { email: string; orgId: string },
  b: { email: string; orgId: string },
): boolean {
  return a.email === b.email && a.orgId === b.orgId;
}

function matchesIdentity(
  a: { email: string; orgId: string },
  b: { email: string; orgId: string },
): boolean {
  return a.email === b.email && (!a.orgId || !b.orgId || a.orgId === b.orgId);
}

async function identityUnknown(): Promise<void> {
  view = {
    state: "error",
    message: "Claude could not check the login. Try again.",
  };
  await recordFailure("no-identity").catch(() => undefined);
}

async function settle(
  login: ActiveLogin,
  code: number | null,
  accessDenied: boolean,
): Promise<void> {
  const existing = await readRegistry();
  const prior = existing.find((a) => a.id === login.accountId);
  if (!login.isNew && !prior) {
    await logoutAccount(login.accountId);
    view = { state: "idle" };
    await recordFailure("cancelled");
    return;
  }
  if (code !== 0) {
    await fail(login, ...exitFailure(login, accessDenied));
    return;
  }

  view = { state: "finishing", accountId: login.accountId };
  let identity = await accountIdentity(login.accountId);
  for (
    let attempt = 1;
    login.isNew && identity.loggedIn === null && attempt < 3;
    attempt++
  ) {
    identity = await accountIdentity(login.accountId);
  }
  if (identity.loggedIn === null) {
    if (login.isNew) {
      await logoutAccount(login.accountId);
      await cleanupNewDir(login);
    }
    return identityUnknown();
  }
  if (!identity.loggedIn || identity.email === "") {
    await fail(
      login,
      "no-identity",
      "Claude reports no login for this account.",
    );
    return;
  }

  const status = await accountIdentity();
  const home =
    status.loggedIn === null
      ? await readDefaultIdentity().catch(() => undefined)
      : status.loggedIn
        ? status
        : undefined;
  if (status.loggedIn === null && !home) return identityUnknown();
  if (login.managed) {
    const reference = prior ?? home;
    if (!reference || !matchesIdentity(identity, reference)) {
      await logoutAccount(login.accountId);
      await fail(
        login,
        "not-home-identity",
        reference
          ? `Sign in with the same Claude account as your terminal login (${maskEmail(reference.email)}).`
          : "Sign in with the same Claude account as your terminal login.",
      );
      return;
    }
  } else if (
    getManagedDefaultId() === undefined &&
    home &&
    sameIdentity(home, identity)
  ) {
    await logoutAccount(login.accountId);
    await fail(login, "home-login", "This is already your home login");
    return;
  }
  const duplicate = existing.find(
    (a) => a.id !== login.accountId && sameIdentity(a, identity),
  );
  if (duplicate) {
    await logoutAccount(login.accountId);
    await fail(
      login,
      "duplicate",
      `${(await registryDisplayNames()).get(duplicate.id) ?? maskEmail(identity.email)} is already added as a Claude account.`,
    );
    return;
  }
  if (login.cancelRequested) {
    await logoutAccount(login.accountId);
    await cleanupNewDir(login);
    view = { state: "idle" };
    await recordFailure("cancelled");
    return;
  }

  const now = new Date().toISOString();
  const record: ClaudeAccountRecord = {
    id: login.accountId,
    email: identity.email,
    orgId: identity.orgId,
    orgName: identity.orgName,
    subscriptionType: identity.subscriptionType,
    createdAt: prior?.createdAt ?? now,
    lastLoginAt: now,
  };
  if (login.managed) {
    await adoptManagedDefault(record);
    await Promise.all(
      managedAdoptedListeners.map((listener) =>
        listener().catch((err: unknown) =>
          console.warn(
            "[accounts] managed default listener failed",
            err instanceof Error ? err.message : err,
          ),
        ),
      ),
    );
  } else {
    await upsertAccount(record);
  }
  await refreshUsage(record.id, "login").catch(() => undefined);
  const usage = getUsage(record.id);
  view = {
    state: "done",
    account: {
      id: record.id,
      displayName:
        (await registryDisplayNames()).get(record.id) ??
        maskEmail(record.email),
      orgName: record.orgName,
      subscriptionType: record.subscriptionType,
      isDefault: false,
      ...(login.managed ? { managedDefault: true } : {}),
      lastLoginAt: record.lastLoginAt,
      usage,
      position: (await readChainOrder()).indexOf(record.id),
      state: "unknown",
      buckets: usageBuckets(usage),
      limitedUntil: null,
      inUse: false,
    },
  };
}

/** Run the post-exit work for a login exactly once. See docs/adr/login-lifetime.md. */
async function finish(
  login: ActiveLogin,
  code: number | null,
  accessDenied: boolean,
): Promise<void> {
  if (login.finished) return;
  login.finished = true;
  clearTimeout(login.timer);
  try {
    await settle(login, code, accessDenied);
  } catch {
    await fail(
      login,
      "save-failed",
      "Claude login could not be saved. Try again.",
    ).catch(() => undefined);
  } finally {
    login.releaseLogin();
    if (active === login) active = null;
  }
}

/** Start a Claude login. See docs/adr/login-lifetime.md. */
export async function startLogin(
  accountId?: string,
  opts: { managedDefault?: boolean } = {},
): Promise<
  | { ok: true }
  | { ok: false; error: "in-flight" | "not-found" | "managed-exists" }
> {
  if (inFlight()) return { ok: false, error: "in-flight" };
  if (opts.managedDefault === true && getManagedDefaultId() !== undefined) {
    return { ok: false, error: "managed-exists" };
  }
  if (accountId !== undefined && isExternalAccountDir(accountId)) {
    return { ok: false, error: "not-found" };
  }
  const isNew = accountId === undefined;
  const id = accountId ?? randomUUID();
  view = { state: "starting", accountId: id };
  const token = Symbol();
  currentStart = token;
  const cancelled = async (): Promise<{ ok: true }> => {
    releaseLogin();
    if (isNew) await removeConfigDir(id);
    return { ok: true };
  };

  let dir: string;
  let claudePath: string;
  const releaseLogin = beginLoginChange(id);
  try {
    await waitForRenewal(id);
    if (currentStart !== token) return cancelled();
    if (!isNew) {
      const known = (await readRegistry()).some((a) => a.id === id);
      if (currentStart !== token) return cancelled();
      if (!known) {
        releaseLogin();
        currentStart = null;
        view = { state: "idle" };
        return { ok: false, error: "not-found" };
      }
    }
    dir = await materializeConfigDir(id);
    if (currentStart !== token) return cancelled();
    claudePath = await getProvider(DEFAULT_PROVIDER_ID).detect();
    if (currentStart !== token) return cancelled();
    if (!isNew) {
      await logoutAccount(id, () => currentStart === token);
      if (currentStart !== token) return cancelled();
    }
  } catch (err) {
    if (currentStart !== token) return cancelled();
    releaseLogin();
    if (isNew) await removeConfigDir(id);
    if (currentStart === token) {
      currentStart = null;
      view = { state: "idle" };
    }
    throw err;
  }
  currentStart = null;

  const login: ActiveLogin = {
    releaseLogin,
    accountId: id,
    isNew,
    managed:
      opts.managedDefault === true ||
      (accountId !== undefined && accountId === getManagedDefaultId()),
    finished: false,
    codeRejected: false,
    timedOut: false,
    cancelRequested: false,
    timer: setTimeout(
      () => {
        login.timedOut = true;
        login.process.kill();
      },
      Number(process.env.DISPATCH_LOGIN_TIMEOUT_MS) || LOGIN_TIMEOUT_MS,
    ),
    process: spawnClaudeLogin(claudePath, dir, {
      onUrl(url) {
        if (active === login && view.state === "starting") {
          view = { state: "awaiting-code", accountId: id, url };
        }
      },
      onInvalidCode() {
        if (active === login) {
          login.codeRejected = true;
          login.process.kill();
        }
      },
    }),
  };
  login.timer.unref();
  active = login;
  void login.process.exited
    .then(({ code, accessDenied }) => finish(login, code, accessDenied))
    .catch(() => undefined);
  return { ok: true };
}

export function submitLoginCode(
  code: string,
): { ok: true } | { ok: false; error: "not-awaiting" } {
  if (!active || view.state !== "awaiting-code") {
    return { ok: false, error: "not-awaiting" };
  }
  active.process.submitCode(code);
  view = { state: "finishing", accountId: active.accountId };
  return { ok: true };
}

/** Abort an in-flight login or clear a finished one. See docs/adr/login-lifetime.md. */
export async function cancelLogin(): Promise<void> {
  const login = active;
  if (login) {
    login.cancelRequested = true;
    if (!login.finished) {
      login.finished = true;
      clearTimeout(login.timer);
      active = null;
      login.process.kill();
      await login.process.exited;
      login.releaseLogin();
      await cleanupNewDir(login);
      await recordFailure("cancelled");
    } else {
      return;
    }
  } else if (view.state === "starting") {
    currentStart = null;
  }
  view = { state: "idle" };
}
