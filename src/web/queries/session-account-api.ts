import { http } from "@/lib/http";
import type { MoveSessionAccountResult } from "../../shared/session-account-view.js";

const MESSAGES: Record<string, string> = {
  "not-found": "That card or account no longer exists.",
  "no-session": "This card has no live session to move.",
  legacy: "This session predates account tracking and cannot move.",
  "limit-unknown":
    "Dispatch found no safe way to leave the usage limit screen. Try again after the limit clears.",
  unconfirmed: "Dispatch did not confirm the account change. Reload to check.",
  draft:
    "The terminal has unsent text. Send or clear it, then pick the account again.",
  "not-started":
    "The session did not start on that account and went back. Select Run Claude to resume the conversation.",
};

const OUTCOMES = ["moved", "same", "queued", "recorded"] as const;

function refusal(error: string): MoveSessionAccountResult {
  return {
    ok: false,
    error,
    message: MESSAGES[error] ?? "Couldn't move the session.",
  };
}

/**
 * Move a card's session onto an account: POST /api/cards/:id/session/account.
 *
 * @remarks
 * A refusal, or a 2xx with an outcome this client does not know (`unconfirmed`), resolves
 * `{ ok: false, error, message }` and never throws, so an unknown answer never reads as a move.
 * 202 means the session is busy and moves when its turn ends. The restart of a stale session is
 * the same call with the session's own account id.
 */
export async function moveSessionAccount(
  cardId: string,
  accountId: string,
  sessionId?: string,
  pin = false,
): Promise<MoveSessionAccountResult> {
  const result = await http<{ outcome?: string } | null>(
    `/api/cards/${encodeURIComponent(cardId)}/session/account`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId,
        ...(sessionId !== undefined && { sessionId }),
        ...(pin && { pin: true }),
      }),
    },
  );
  if (!result.ok) {
    if (result.status === 404) return refusal("not-found");
    if (result.status === 409 && result.error !== null) {
      return refusal(result.error);
    }
    return refusal(result.status === 409 ? "conflict" : "failed");
  }
  const outcome = OUTCOMES.find((known) => known === result.data?.outcome);
  return outcome === undefined ? refusal("unconfirmed") : { ok: true, outcome };
}
