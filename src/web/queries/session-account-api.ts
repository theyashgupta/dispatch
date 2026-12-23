import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../shared/account-chain.js";
import { http } from "@/lib/http";
import type { MoveSessionAccountResult } from "../../shared/session-account-view.js";

const MESSAGES: Record<string, string> = {
  [RENEWAL_STUCK_CODE]: RENEWAL_STUCK_MESSAGE,
  "not-found": "That card or account no longer exists.",
  "no-session": "This card has no live session to move.",
  legacy: "This session predates account tracking and cannot move.",
  "limit-unknown":
    "Dispatch found no safe way to leave the usage limit screen. Try again after the limit clears.",
  unconfirmed: "Dispatch did not confirm the account change. Reload to check.",
  draft:
    "The terminal has unsent text. Send or clear it, then pick the account again.",
  "not-started":
    "The account change did not complete. Check the card for details.",
};

const OUTCOMES = ["moved", "same", "queued", "recorded"] as const;

function refusal(
  error: string,
): Extract<MoveSessionAccountResult, { ok: false }> {
  return {
    ok: false,
    error,
    message: MESSAGES[error] ?? "Couldn't move the session.",
  };
}

/**
 * Move a card's session onto an account.
 *
 * @remarks A refusal, or a 2xx with an outcome this client does not know (`unconfirmed`), resolves `{ ok: false,
 * error, message }`, so an unknown answer never reads as a move. 202 means the session is busy and moves when its turn
 * ends. The restart of a stale session is the same call with the session's own account id.
 */
export async function moveSessionAccount(
  cardId: string,
  accountId: string,
  sessionId?: string,
  pin = false,
): Promise<MoveSessionAccountResult> {
  const result = await postMove(cardId, {
    accountId,
    sessionId,
    ...(pin && { pin: true }),
  });
  if (!result.ok) return result;
  const outcome = OUTCOMES.find((known) => known === result.data?.outcome);
  return outcome === undefined ? refusal("unconfirmed") : { ok: true, outcome };
}

export interface TerminalMoveVars {
  cardId: string;
  sessionId: string;
  accountId: string;
}

export async function moveInTerminal({
  cardId,
  sessionId,
  accountId,
}: TerminalMoveVars) {
  const result = await postMove(cardId, {
    accountId,
    sessionId,
    inTerminal: true,
  });
  if (!result.ok) return result;
  return result.status === 202 && result.data?.outcome === "waiting"
    ? ({ ok: true, outcome: "waiting" } as const)
    : refusal("unconfirmed");
}

async function postMove(
  cardId: string,
  body: {
    accountId: string;
    sessionId?: string;
    pin?: boolean;
    inTerminal?: boolean;
  },
) {
  const result = await http<{ outcome?: string } | null>(
    `/api/cards/${encodeURIComponent(cardId)}/session/account`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!result.ok) {
    if (result.status === 404) return refusal("not-found");
    if (result.status === 409 && result.error !== null) {
      return refusal(result.error);
    }
    return refusal(result.status === 409 ? "conflict" : "failed");
  }
  return result;
}
