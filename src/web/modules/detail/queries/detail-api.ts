import type {
  BoardKey,
  Card,
  LinearComment,
} from "../../../../shared/types.js";
import { http, httpError } from "@/lib/http";
import {
  boardRequest,
  type BoardRequestResult,
} from "@/queries/board-create-api";

export async function moveCardToBoard(
  id: string,
  board: BoardKey,
): Promise<BoardRequestResult<{ card: Card }>> {
  return boardRequest<{ card: Card }>(
    `/api/cards/${encodeURIComponent(id)}/move-board`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ board }),
    },
  );
}

/**
 * Ensure a ttyd terminal for a card's live session.
 *
 * @remarks The backend spawns or reuses ttyd single-flight and answers 202, and the SSE snapshot carries the outcome, so there is no response body to parse. Throws on any non-2xx.
 */
export async function ensureTerminal(id: string): Promise<void> {
  const result = await http(`/api/cards/${encodeURIComponent(id)}/terminal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  if (!result.ok) {
    throw httpError("ensureTerminal", result);
  }
}

/**
 * Relaunch claude inside a card's live shell session.
 *
 * @remarks The terminal shows the launch after a 202. A 409 explains why the server refused the launch, including a pending launch, an existing agent or another foreground program. Any non-2xx throws.
 */
export async function runClaude(id: string): Promise<void> {
  const result = await http(`/api/cards/${encodeURIComponent(id)}/run-claude`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  if (!result.ok) {
    const text = (result.body as { text?: unknown } | null)?.text;
    if (typeof text === "string" && text.trim()) throw new Error(text);
    if (result.error) throw new Error(result.error);
    throw httpError("runClaude", result);
  }
}

/**
 * The stored Linear comments of a card.
 *
 * @remarks Oldest first.
 */
export async function getCardComments(id: string): Promise<LinearComment[]> {
  const result = await http<{ comments: LinearComment[] }>(
    `/api/cards/${encodeURIComponent(id)}/comments`,
  );
  if (!result.ok) {
    throw httpError("getCardComments", result);
  }
  return result.data.comments;
}

type LinearActionResult =
  | { ok: true }
  | { ok: false; status: number; error: string | null };

/**
 * POST a Linear action for a card and keep a failure as typed data.
 *
 * @remarks A JSON body and its Content-Type go out only when `body` is given. `assign-me` sends neither. `status` is 0 when the request never got an answer.
 */
async function linearAction(
  id: string,
  action: string,
  body?: object,
): Promise<LinearActionResult> {
  try {
    const result = await http(
      `/api/cards/${encodeURIComponent(id)}/${action}`,
      body === undefined
        ? { method: "POST" }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    );
    if (result.ok) return { ok: true };
    return { ok: false, status: result.status, error: result.error };
  } catch {
    return { ok: false, status: 0, error: null };
  }
}

/**
 * Post a Linear comment.
 *
 * @remarks A 502 also sets the card's `linearError`, which arrives over SSE. `error` carries the server's fixed copy, or null when the request never got an answer.
 */
export function postCardComment(
  id: string,
  body: string,
): Promise<LinearActionResult> {
  return linearAction(id, "comment", { body });
}

export function assignCardToMe(id: string): Promise<LinearActionResult> {
  return linearAction(id, "assign-me");
}

export function setCardLinearState(
  id: string,
  stateId: string,
): Promise<LinearActionResult> {
  return linearAction(id, "linear-state", { stateId });
}

type SetBlockedByResult =
  | { ok: true }
  | { ok: false; status: number; error: string | null; reason: string | null };

/**
 * Replace a card's blockers.
 *
 * @remarks A refusal resolves as typed data, with the server's `reason` read from the failure body. `status` is 0 when the request never got an answer.
 */
export async function setCardBlockedBy(
  id: string,
  blockedBy: string[],
): Promise<SetBlockedByResult> {
  try {
    const result = await http(
      `/api/cards/${encodeURIComponent(id)}/blocked-by`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockedBy }),
      },
    );
    if (result.ok) return { ok: true };
    const reason = (result.body as { reason?: unknown } | null)?.reason;
    return {
      ok: false,
      status: result.status,
      error: result.error,
      reason: typeof reason === "string" ? reason : null,
    };
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

export function restartSession(id: string) {
  return boardRequest<{ ok: true }>(
    `/api/cards/${encodeURIComponent(id)}/restart-session`,
    { method: "POST" },
  );
}
