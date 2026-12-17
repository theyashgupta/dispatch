import { Router } from "express";
import { SWITCH_NOW_REASON } from "../../shared/account-chain.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type AccountSwitchResponse,
} from "../../shared/types.js";
import {
  getActiveAccountId,
  readRegistry,
  setAccountLabel,
  setActiveAccount,
  setChainOrder,
} from "../services/orchestration/claude-accounts.js";
import {
  listAccountIdentityRows,
  listAccountSessions,
  listSwitchableSessions,
  managedDefaultOffered,
  manualSwitchRefusal,
  listAccountSummaries,
  readChainView,
  removeAccountAndLogout,
} from "../services/orchestration/claude-account-ops.js";
import {
  requestFailover,
  noteManualSwitch,
  runInChainQueue,
  updateChainSettings,
} from "../services/orchestration/account-chain.js";
import { getClaudeAccountsSettings } from "../shared/config/index.js";
import { applyAccountChoice } from "../services/orchestration/session-account-apply.js";
import { applyReviewAccountChoice } from "../services/orchestration/pr-review-session.js";
import { applyChatAccountChoice } from "../modules/chats/index.js";
import {
  cancelLogin,
  getLoginView,
  startLogin,
  submitLoginCode,
} from "../services/orchestration/claude-login.js";
import { refreshUsageManually } from "../services/orchestration/claude-usage.js";
import {
  ConflictError,
  HttpError,
  NotFoundError,
  ValidationError,
} from "../shared/errors/index.js";
import {
  accountOrDefaultIdSchema,
  activeBodySchema,
  chainOrderBodySchema,
  chainSettingsBodySchema,
  labelBodySchema,
  loginBodySchema,
  loginCodeBodySchema,
  removableAccountIdSchema,
} from "./accounts-schemas.js";
import {
  httpErrorHandler,
  orFail,
  parseOrThrow,
} from "../shared/http/index.js";

/**
 * Claude account routes, mounted behind the app-level remote gate like every `/api` router. No
 * handler ever returns a token, a config-dir path, or CLI output; ids are matched against the
 * registry before they touch the filesystem. Unexpected throws map to a generic 500.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export const accountsRouter = Router();

accountsRouter.get("/accounts", async (_req, res) => {
  const body = await orFail("accounts-read-failed", async () => {
    const accounts = await listAccountSummaries();
    const sessions = await listAccountSessions();
    return {
      activeId: getActiveAccountId(),
      accounts,
      sessions,
      switchable: await listSwitchableSessions(sessions),
      chain: await readChainView(),
      managedDefaultOffer: await managedDefaultOffered(),
    };
  });
  res.status(200).json(body);
});

accountsRouter.get("/accounts/identities", async (_req, res) => {
  const accounts = await orFail(
    "accounts-read-failed",
    listAccountIdentityRows,
  );
  res.status(200).json({ accounts });
});

accountsRouter.put("/accounts/:id/label", async (req, res) => {
  const id = parseOrThrow(removableAccountIdSchema, req.params.id);
  const { label } = parseOrThrow(labelBodySchema, req.body);
  const result = await orFail("accounts-write-failed", () =>
    setAccountLabel(id, label),
  );
  if (!result.ok) throw new NotFoundError(result.error);
  res.status(200).json({ label: label ?? null });
});

accountsRouter.put("/accounts/active", async (req, res) => {
  const { id, applyToRunning } = parseOrThrow(activeBodySchema, req.body);
  const outcome = await runInChainQueue(async () => {
    const refusal = await orFail("accounts-read-failed", () =>
      manualSwitchRefusal(id),
    );
    if (refusal !== null) return { ok: false as const, error: refusal };
    const result = await orFail("accounts-write-failed", () =>
      setActiveAccount(id),
    );
    if (!result.ok) return result;
    await noteManualSwitch();
    void refreshUsageManually(getActiveAccountId()).catch(() => undefined);
    const cards = await orFail("accounts-apply-failed", () =>
      applyAccountChoice(applyToRunning, id),
    );
    const reviews = await orFail("accounts-apply-failed", () =>
      applyReviewAccountChoice(applyToRunning, id),
    );
    const chats = await orFail("accounts-apply-failed", () =>
      applyChatAccountChoice(applyToRunning, id),
    );
    const applied = {
      moved: [...cards.moved, ...reviews.moved, ...chats.moved],
      queued: [...cards.queued, ...reviews.queued, ...chats.queued],
      skipped: [...cards.skipped, ...reviews.skipped, ...chats.skipped].filter(
        ({ reason }) => reason !== "same" && reason !== "lost",
      ),
    };
    return { ok: true as const, applied };
  });
  if (!outcome.ok) {
    throw outcome.error === "not-found"
      ? new NotFoundError(outcome.error)
      : new ConflictError(outcome.error);
  }
  const body: AccountSwitchResponse = {
    activeId: getActiveAccountId(),
    ...outcome.applied,
  };
  res.status(200).json(body);
});

accountsRouter.put("/accounts/chain/order", async (req, res) => {
  const { order } = parseOrThrow(chainOrderBodySchema, req.body);
  const result = await orFail("accounts-write-failed", () =>
    setChainOrder(order),
  );
  if (!result.ok) throw new ValidationError(result.error);
  res.status(200).json({ order: result.order });
});

accountsRouter.put("/accounts/chain/settings", async (req, res) => {
  const patch = parseOrThrow(chainSettingsBodySchema, req.body);
  const merged = { ...getClaudeAccountsSettings(), ...patch };
  if (merged.hysteresisPercent >= merged.thresholdPercent) {
    throw new ValidationError("invalid-settings");
  }
  await orFail("settings-write-failed", () => updateChainSettings(patch));
  res.status(200).json(getClaudeAccountsSettings());
});

accountsRouter.post("/accounts/chain/switch-now", async (_req, res) => {
  const result = await orFail("switch-now-failed", () =>
    requestFailover(SWITCH_NOW_REASON),
  );
  if (!result.ok) throw new ConflictError(result.error);
  res.status(200).json({ to: result.to, moves: result.moves });
});

accountsRouter.get("/accounts/login", (_req, res) => {
  res.status(200).json(getLoginView());
});

accountsRouter.post("/accounts/login", async (req, res) => {
  const { accountId, managedDefault } = parseOrThrow(loginBodySchema, req.body);
  const result = await orFail("login-start-failed", () =>
    startLogin(accountId, { managedDefault }),
  );
  if (!result.ok) {
    throw new HttpError(result.error === "not-found" ? 404 : 409, result.error);
  }
  res.status(202).json(getLoginView());
});

accountsRouter.post("/accounts/login/code", (req, res) => {
  const { code } = parseOrThrow(loginCodeBodySchema, req.body);
  const result = submitLoginCode(code);
  if (!result.ok) throw new ConflictError(result.error);
  res.status(200).json(getLoginView());
});

accountsRouter.delete("/accounts/login", async (_req, res) => {
  await orFail("login-cancel-failed", cancelLogin);
  res.status(200).json(getLoginView());
});

accountsRouter.post("/accounts/:id/usage/refresh", async (req, res) => {
  const id = parseOrThrow(accountOrDefaultIdSchema, req.params.id);
  const known = await orFail(
    "usage-refresh-failed",
    async () =>
      id === DEFAULT_CLAUDE_ACCOUNT_ID ||
      (await readRegistry()).some((a) => a.id === id),
  );
  if (!known) throw new NotFoundError("not-found");
  const result = await orFail("usage-refresh-failed", () =>
    refreshUsageManually(id),
  );
  if (!result.ok) throw new HttpError(429, result.error);
  res.status(200).json({ usage: result.usage });
});

accountsRouter.delete("/accounts/:id", async (req, res) => {
  const id = parseOrThrow(removableAccountIdSchema, req.params.id);
  const result = await orFail("accounts-write-failed", () =>
    removeAccountAndLogout(id),
  );
  if (!result.ok) throw new NotFoundError(result.error);
  res.status(200).json({ ok: true, activeId: getActiveAccountId() });
});

accountsRouter.use(httpErrorHandler);
