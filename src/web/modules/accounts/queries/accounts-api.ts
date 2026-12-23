import type {
  AccountSwitchResponse,
  ApplyChoice,
  ClaudeAccountIdentity,
  ClaudeAccountsSettings,
  ClaudeLoginView,
  ClaudeUsageSnapshot,
} from "../../../../shared/types.js";
import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../../shared/account-chain.js";
import { http, httpError } from "@/lib/http";

const SWITCH_REFUSALS = new Map([
  [
    "account-needs-login",
    "This account needs a new login. Log in again, then switch.",
  ],
  [
    "account-shadowed-by-home",
    "This account is the same login as Default. Switch to Default or remove the duplicate.",
  ],
]);

export async function setActiveAccount(
  id: string,
  applyToRunning: ApplyChoice,
): Promise<
  | { ok: true; moved: number; queued: number; skipped: number }
  | { ok: false; error: string }
> {
  const result = await http<AccountSwitchResponse>("/api/accounts/active", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, applyToRunning }),
  });
  if (result.ok) {
    return {
      ok: true,
      moved: result.data.moved.length,
      queued: result.data.queued.length,
      skipped: result.data.skipped.length,
    };
  }
  const refusal =
    result.status === 409 ? SWITCH_REFUSALS.get(result.error ?? "") : undefined;
  if (refusal) return { ok: false, error: refusal };
  if (result.status === 404) {
    return { ok: false, error: "That account is no longer registered." };
  }
  return { ok: false, error: "Couldn't switch the Claude account." };
}

/**
 * Read the full email of each account.
 *
 * @remarks A failure reads as no emails, so the rows
 * keep their display names.
 */
export async function getAccountIdentities(): Promise<ClaudeAccountIdentity[]> {
  const result = await http<{ accounts: ClaudeAccountIdentity[] }>(
    "/api/accounts/identities",
  );
  return result.ok ? result.data.accounts : [];
}

export async function setAccountLabel(
  id: string,
  label: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await http<{ label: string | null }>(
    `/api/accounts/${encodeURIComponent(id)}/label`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label }),
    },
  );
  if (result.ok) return { ok: true };
  if (result.error === "label-too-long") {
    return { ok: false, error: "Use 64 characters or fewer for a label." };
  }
  return { ok: false, error: "Couldn't save the label." };
}

/**
 * Fetch an account's usage now.
 *
 * @remarks A 429 means the 30 second limiter refused, which the caller shows as a wait notice rather than an error.
 */
export async function refreshAccountUsage(
  id: string,
): Promise<
  { ok: true; usage: ClaudeUsageSnapshot } | { ok: false; error: string }
> {
  const result = await http<{ usage: ClaudeUsageSnapshot }>(
    `/api/accounts/${encodeURIComponent(id)}/usage/refresh`,
    {
      method: "POST",
    },
  );
  if (result.ok) {
    return { ok: true, usage: result.data.usage };
  }
  if (result.status === 429) {
    return { ok: false, error: "Wait 30 seconds between refreshes." };
  }
  return { ok: false, error: "Couldn't refresh usage." };
}

/**
 * Start a Claude login for a new, repaired or managed Default account.
 *
 * @remarks Only a login already in progress should reopen the pending dialog.
 */
export async function startLogin(
  target: { accountId?: string; managedDefault?: true } = {},
): Promise<
  | { ok: true; accountId: string | null }
  | { ok: false; error: string; inFlight?: boolean }
> {
  const result = await http<ClaudeLoginView | null>("/api/accounts/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
  });
  if (result.ok) {
    const view = result.data;
    return {
      ok: true,
      accountId:
        view && "accountId" in view
          ? view.accountId
          : (target.accountId ?? null),
    };
  }
  if (result.status === 409 && result.error === RENEWAL_STUCK_CODE)
    return { ok: false, error: RENEWAL_STUCK_MESSAGE };
  if (result.status === 409 && result.error === "managed-exists") {
    return {
      ok: false,
      error: "The Default account already uses a Dispatch login.",
    };
  }
  if (result.status === 409) {
    return {
      ok: false,
      error: "A Claude login is already in progress.",
      inFlight: true,
    };
  }
  if (result.status === 404) {
    return { ok: false, error: "That account is no longer registered." };
  }
  return { ok: false, error: "Couldn't start the Claude login." };
}

export async function getLoginState(): Promise<ClaudeLoginView> {
  const result = await http<ClaudeLoginView>("/api/accounts/login");
  if (!result.ok) {
    throw httpError("getLoginState", result);
  }
  return result.data;
}

export async function submitLoginCode(
  code: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await http("/api/accounts/login/code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (result.ok) return { ok: true };
  if (result.status === 409) {
    return { ok: false, error: "No login is waiting for a code." };
  }
  if (result.status === 400) {
    return { ok: false, error: "Paste the whole code on one line." };
  }
  return { ok: false, error: "Couldn't submit the code." };
}

export async function cancelLogin(): Promise<void> {
  await http("/api/accounts/login", { method: "DELETE" }).catch(
    () => undefined,
  );
}

/**
 * Remove an added account.
 *
 * @remarks The default account cannot be removed.
 */
export async function removeAccount(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await http(`/api/accounts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (result.ok) return { ok: true };
  if (result.status === 409 && result.error === RENEWAL_STUCK_CODE)
    return { ok: false, error: RENEWAL_STUCK_MESSAGE };
  if (result.status === 404) {
    return { ok: false, error: "That account is no longer registered." };
  }
  if (result.status === 400) {
    return { ok: false, error: "The Default account cannot be removed." };
  }
  return { ok: false, error: "Couldn't remove the account." };
}

/**
 * Save the full chain order.
 *
 * @remarks The body always carries every account id once. A 400 means the list no longer matches the registered accounts.
 */
export async function setChainOrder(
  order: string[],
): Promise<{ ok: true; order: string[] } | { ok: false; error: string }> {
  const result = await http<{ order: string[] }>("/api/accounts/chain/order", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order }),
  });
  if (result.ok) return { ok: true, order: result.data.order };
  if (result.status === 400) {
    return {
      ok: false,
      error: "The accounts changed. Reload and try the move again.",
    };
  }
  return { ok: false, error: "Couldn't save the account order." };
}

export async function setChainSettings(
  patch: Partial<ClaudeAccountsSettings>,
): Promise<
  { ok: true; settings: ClaudeAccountsSettings } | { ok: false; error: string }
> {
  const result = await http<ClaudeAccountsSettings>(
    "/api/accounts/chain/settings",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  if (result.ok) return { ok: true, settings: result.data };
  if (result.status === 400) {
    return { ok: false, error: "That value is out of range." };
  }
  return { ok: false, error: "Couldn't save the setting." };
}

/**
 * Move to the next eligible account now.
 *
 * @remarks A 409 with the code `no-eligible-account` means every other account is limited or signed out.
 */
export async function switchNow(): Promise<
  { ok: true; to: string } | { ok: false; error: string }
> {
  const result = await http<{ to: string }>("/api/accounts/chain/switch-now", {
    method: "POST",
  });
  if (result.ok) return { ok: true, to: result.data.to };
  if (result.status === 409 && result.error === "no-eligible-account") {
    return {
      ok: false,
      error: "No other account can take over right now.",
    };
  }
  return { ok: false, error: "Couldn't switch the account." };
}

/**
 * Pin a session to its account or release it.
 *
 * @remarks A pinned session stays on its account when the chain moves.
 */
export async function setSessionPin(
  cardId: string,
  sessionId: string,
  pinned: boolean,
): Promise<{ ok: true; pinned: boolean } | { ok: false; error: string }> {
  const result = await http<{ pinned: boolean }>(
    `/api/cards/${encodeURIComponent(cardId)}/session/account-pin`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, pinned }),
    },
  );
  if (result.ok) return { ok: true, pinned: result.data.pinned };
  if (result.status === 404 || result.status === 400) {
    return { ok: false, error: "That session is no longer running." };
  }
  return { ok: false, error: "Couldn't change the pin." };
}
