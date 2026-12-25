import { withBoard } from "../../shared/board-select.js";
import type { ActionRefusal } from "../../shared/memory-refusal.js";
import type {
  ArchivedGroupSummary,
  BoardKey,
  Card,
  Column,
  ResumeTarget,
  UnwindDestination,
} from "../../shared/types.js";
import { http, httpError } from "@/lib/http";

export class MoveRefusal extends Error {}

/**
 * Move a card to a column.
 *
 * @remarks The SSE snapshot reconciles the authoritative state, so callers treat it as fire-and-forget.
 * Rejects on non-2xx so callers can log or roll back.
 */
export async function moveCard(id: string, column: Column): Promise<void> {
  const result = await http(`/api/cards/${encodeURIComponent(id)}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ column }),
  });
  if (!result.ok) {
    if (result.status === 409 && result.error?.trim())
      throw new MoveRefusal(result.error);
    throw httpError("moveCard", result);
  }
}

export async function setCardInboxDismissed(
  id: string,
  dismissed: boolean,
): Promise<void> {
  const result = await http(
    `/api/cards/${encodeURIComponent(id)}/inbox-dismiss`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismissed }),
    },
  );
  if (!result.ok) {
    throw httpError("setCardInboxDismissed", result);
  }
}

/**
 * Persist a reviewed ticket draft.
 *
 * @remarks The server re-validates title and description including the DISPATCH_STATUS guard, so the
 * client's draft is never trusted. A 201 resolves the created `Card`, a validation 400 resolves the
 * parsed `{ error }` code, and network failures and every other status resolve
 * `{ ok: false, error: null }`.
 */
export async function createLocalTicket(
  board: BoardKey,
  title: string,
  description: string,
  images: readonly string[] = [],
): Promise<{ ok: true; card: Card } | { ok: false; error: string | null }> {
  try {
    const result = await http<Card>(withBoard("/api/cards", board), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, description, images }),
    });
    if (!result.ok) {
      if (result.status === 400) {
        return { ok: false, error: result.error };
      }
      return { ok: false, error: null };
    }
    return { ok: true, card: result.data };
  } catch {
    return { ok: false, error: null };
  }
}

const MEMORY_PRESSURE = "memory-pressure";

function refusalReason(body: unknown): string {
  const reason = (body as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : "";
}

const ACCOUNT_REFUSALS: ReadonlySet<string> = new Set([
  "account-unknown",
  "account-folder-missing",
  "account-signed-out",
  "session-running",
]);

export type StartResult =
  | { ok: true }
  | { ok: false; error: string; variant?: string };

/**
 * Starts a card's session.
 *
 * @remarks A 202 resolves `{ ok: true }`, a 400 resolves its error and `config` or `playbook` variant, a
 * 409 `memory-pressure` resolves variant `memory` with the reason, a 409 account refusal resolves its
 * code with variant `account`, another 409 with a code resolves that code, and any other status throws.
 * Each optional argument reaches the body only when the caller supplies it (`newSession` only when `true`
 * ), so the request stays byte-identical for callers that do not opt in.
 */
export async function startCard(
  id: string,
  extraDirection: string,
  folder?: string,
  repos?: { path: string; base: string }[],
  playbook?: string,
  newSession?: boolean,
  inheritFrom?: string,
  accountId?: string,
  provider?: "codex",
): Promise<StartResult> {
  const body = {
    extraDirection,
    folder,
    repos,
    playbook,
    newSession: newSession === true ? true : undefined,
    inheritFrom,
    accountId,
    provider,
  };
  const result = await http(`/api/cards/${encodeURIComponent(id)}/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (result.ok) {
    return { ok: true };
  }
  if (result.status === 400) {
    const failure = (result.body ?? {}) as {
      error?: string;
      variant?: string;
    };
    return {
      ok: false,
      error: failure.error ?? "Start failed.",
      variant: failure.variant,
    };
  }
  if (result.status === 409 && result.error === MEMORY_PRESSURE) {
    return { ok: false, error: refusalReason(result.body), variant: "memory" };
  }
  if (
    result.status === 409 &&
    result.error !== null &&
    ACCOUNT_REFUSALS.has(result.error)
  ) {
    return { ok: false, error: result.error, variant: "account" };
  }
  if (result.status === 409 && result.error !== null) {
    return { ok: false, error: result.error };
  }
  throw httpError("startCard", result);
}

export type StartGroupResult =
  | { ok: true; card: Card }
  | {
      ok: false;
      error: string;
      variant?: "config" | "playbook" | "ineligible" | "memory" | "account";
      ineligibleIds?: string[];
    };

export async function startGroup(
  board: BoardKey,
  input: {
    title: string;
    memberIds: string[];
    folder: string;
    repos: { path: string; base: string }[];
    playbook?: string;
    extraDirection?: string;
    accountId?: string;
  },
): Promise<StartGroupResult> {
  const result = await http<{ card: Card }>(
    withBoard("/api/cards/group", board),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  if (result.ok && result.status === 202) {
    return { ok: true, card: result.data.card };
  }
  if (!result.ok && result.status === 400) {
    const failure = (result.body ?? {}) as {
      error?: string;
      variant?: string;
    };
    return {
      ok: false,
      error: failure.error ?? "Start failed.",
      variant:
        failure.variant === "config" || failure.variant === "playbook"
          ? failure.variant
          : undefined,
    };
  }
  if (!result.ok && result.status === 409) {
    const failure = (result.body ?? {}) as {
      error?: string;
      ineligibleIds?: unknown;
    };
    if (failure.error === MEMORY_PRESSURE) {
      return {
        ok: false,
        error: refusalReason(result.body),
        variant: "memory",
      };
    }
    if (failure.error !== undefined && ACCOUNT_REFUSALS.has(failure.error)) {
      return { ok: false, error: failure.error, variant: "account" };
    }
    if (Array.isArray(failure.ineligibleIds)) {
      return {
        ok: false,
        error: failure.error ?? "Some selected tickets are no longer eligible.",
        variant: "ineligible",
        ineligibleIds: failure.ineligibleIds.filter(
          (x): x is string => typeof x === "string",
        ),
      };
    }
    return { ok: false, error: failure.error ?? "Start failed." };
  }
  throw new Error(
    `startGroup failed: ${result.status} ${result.ok ? "" : result.statusText}`,
  );
}

/**
 * Promote a local card to a Linear issue.
 *
 * @remarks 400 and 409 carry renderable copy. Any other failure answers `error: null`, and the card's
 * `syncError` arrives over SSE.
 */
export async function syncCardToLinear(
  id: string,
  target: { teamId: string; stateId?: string },
): Promise<{ ok: true; card: Card } | { ok: false; error: string | null }> {
  try {
    const result = await http<Card>(
      `/api/cards/${encodeURIComponent(id)}/sync-linear`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(target),
      },
    );
    if (result.ok) return { ok: true, card: result.data };
    if (result.status === 400 || result.status === 409) {
      return { ok: false, error: result.error };
    }
    return { ok: false, error: null };
  } catch {
    return { ok: false, error: null };
  }
}

/**
 * Generate a local ticket draft.
 *
 * @remarks Non-OK statuses (400, 409, 502) resolve `{ ok: false }`. An abort or network failure rejects
 * and is deliberately not caught here, so the caller can tell a user abort (`AbortError`) from every
 * other failure.
 */
export async function generateTicketDraft(
  direction: string,
  signal: AbortSignal,
  images: readonly string[] = [],
): Promise<{ ok: true; title: string; description: string } | { ok: false }> {
  const result = await http<{ title: string; description: string }>(
    "/api/cards/draft",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction, images }),
      signal,
    },
  );
  if (!result.ok) {
    return { ok: false };
  }
  return {
    ok: true,
    title: result.data.title,
    description: result.data.description,
  };
}

export async function generateGroupTitle(
  memberIds: string[],
  signal: AbortSignal,
): Promise<{ ok: true; phrase: string } | { ok: false }> {
  const result = await http<{ phrase: string }>("/api/cards/group-title", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ memberIds }),
    signal,
  });
  if (!result.ok) {
    return { ok: false };
  }
  return { ok: true, phrase: result.data.phrase };
}

/**
 * Offer a Done card's workspace cleanup.
 *
 * @remarks The client sends only the card id and a `force` flag, because every path and session is
 * server-derived. `force: true` bypasses the dirty-worktree preflight and discards uncommitted work.
 * Throws on any non-2xx.
 */
export async function cleanupCard(id: string, force = false): Promise<void> {
  const result = await http(`/api/cards/${encodeURIComponent(id)}/cleanup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force }),
  });
  if (!result.ok) {
    throw httpError("cleanupCard", result);
  }
}

export async function resetCard(
  id: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const result = await http(`/api/cards/${encodeURIComponent(id)}/reset`, {
    method: "POST",
  });
  if (result.ok) return { ok: true };
  const body = result.body as {
    error?: string;
  } | null;
  if (body?.error)
    return { ok: false, status: result.status, error: body.error };
  throw httpError("resetCard", result);
}

export type ResumeResult = { ok: true } | ({ ok: false } & ActionRefusal);

async function postCardAction(
  id: string,
  action:
    | "session/resume"
    | "session/park"
    | "resume"
    | "pause"
    | "unpause"
    | "stop-session",
): Promise<ResumeResult> {
  try {
    const result = await http(
      `/api/cards/${encodeURIComponent(id)}/${action}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
    );
    if (result.ok) {
      return { ok: true };
    }
    const body = (result.body ?? {}) as {
      error?: unknown;
      reason?: unknown;
      text?: unknown;
    };
    return {
      ok: false,
      status: result.status,
      ...(typeof body.text === "string" && { text: body.text }),
      ...(typeof body.error === "string" && { error: body.error }),
      ...(typeof body.reason === "string" && { reason: body.reason }),
    };
  } catch {
    return { ok: false, status: null };
  }
}

/**
 * Resume a dead In Review session.
 *
 * @remarks Resolves `{ ok: true }` on 2xx and `{ ok: false, status }` on a non-2xx so the caller can tell
 * a 409 conflict from other failures, with `status` null on a network failure. A JSON body adds its
 * `error` code and `reason`. The client sends only the card id, because the worktree path is
 * server-owned.
 */
export function resumeCard(id: string): Promise<ResumeResult> {
  return postCardAction(id, "resume");
}

/**
 * Stop the live session of a Done card.
 *
 * @remarks A 409 (the card is not in Done, or has no live session) carries its status, and a network
 * failure has a null status. The stop keeps every file.
 */
export function stopSession(id: string): Promise<ResumeResult> {
  return postCardAction(id, "stop-session");
}

/** A parked session has a dedicated endpoint that waits for readiness. */
export function resumeParkedSession(id: string): Promise<ResumeResult> {
  return postCardAction(id, "session/resume");
}

/** Park the active session without moving its card. */
export function parkSession(id: string): Promise<ResumeResult> {
  return postCardAction(id, "session/park");
}

export function pauseCard(id: string): Promise<ResumeResult> {
  return postCardAction(id, "pause");
}

export function unpauseCard(id: string): Promise<ResumeResult> {
  return postCardAction(id, "unpause");
}

/**
 * Fetch a single card by id.
 *
 * @remarks Resolves `null` on a 400 (unknown id), so a card that has gone away reads distinctly from a network
 * failure, which still throws.
 */
export async function getCard(
  id: string,
): Promise<{ card: Card; members: Card[] } | null> {
  const result = await http<{ card: Card; members: Card[] }>(
    `/api/cards/${encodeURIComponent(id)}`,
  );
  if (result.status === 400) {
    return null;
  }
  if (!result.ok) {
    throw httpError("getCard", result);
  }
  return result.data;
}

/**
 * Read which conversation Resume will open.
 *
 * @remarks A 404 (unknown card) or 409 (no session) throws, so the caller shows the error line.
 */
export async function getResumeTarget(id: string): Promise<ResumeTarget> {
  const result = await http<ResumeTarget>(
    `/api/cards/${encodeURIComponent(id)}/resume-target`,
  );
  if (!result.ok) {
    throw httpError("getResumeTarget", result);
  }
  return result.data;
}

/**
 * Unwind a group.
 *
 * @remarks `id` may be the group card or any member. A 200 gives the redacted archive summary, a 400, 404
 * or 409 gives the server's reason, and any other status throws.
 */
export async function unwindGroup(
  id: string,
  to: UnwindDestination,
): Promise<
  | { ok: true; archived: ArchivedGroupSummary }
  | { ok: false; status: number; error: string }
> {
  const result = await http<{ archived: ArchivedGroupSummary }>(
    `/api/cards/${encodeURIComponent(id)}/unwind`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to }),
    },
  );
  if (result.ok) {
    return { ok: true, archived: result.data.archived };
  }
  if (result.status === 400 || result.status === 404 || result.status === 409) {
    return {
      ok: false,
      status: result.status,
      error: result.error ?? "Couldn't unwind this group.",
    };
  }
  throw httpError("unwindGroup", result);
}

/**
 * Move a card's active pointer to a sibling session.
 *
 * @remarks The store's single-writer switch runs server-side and the SSE snapshot carries the outcome, so
 * there is no response body to parse. The switcher's optimistic highlight is local state reconciled by
 * the next broadcast, and this call does not drive it. Throws on any non-2xx.
 */
export async function switchSession(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const result = await http(
    `/api/cards/${encodeURIComponent(cardId)}/session`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    },
  );
  if (!result.ok) {
    throw httpError("switchSession", result);
  }
}

/**
 * Open a card's workspace folder in VS Code or Cursor.
 *
 * @remarks Sends only the `editor` discriminant, because the server reads the path from `card.workspacePath`, never
 * from the client.
 */
export async function openEditor(
  id: string,
  editor: "code" | "cursor",
): Promise<void> {
  const result = await http(
    `/api/cards/${encodeURIComponent(id)}/open-editor`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ editor }),
    },
  );
  if (!result.ok) {
    throw httpError("openEditor", result);
  }
}
