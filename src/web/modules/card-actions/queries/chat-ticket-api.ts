import type {
  MakeTicketRequest,
  MakeTicketResponse,
  TicketDraft,
} from "../../../../shared/chats.js";
import { http, httpError } from "@/lib/http";
import { CHAT_GONE } from "@/modules/card-actions/domain/ticket-copy";

export type MakeTicketResult =
  | ({ ok: true } & MakeTicketResponse)
  | { ok: false; error: string | null };

/**
 * Read the ticket draft of a chat: GET /api/chats/:id/ticket-draft.
 *
 * @remarks A 404 rejects with the message `chat-gone`, so the dialog can tell a deleted chat from a failed read.
 */
export async function getTicketDraft(id: string): Promise<TicketDraft> {
  const result = await http<TicketDraft>(
    `/api/chats/${encodeURIComponent(id)}/ticket-draft`,
  );
  if (!result.ok && result.status === 404) throw new Error(CHAT_GONE);
  if (!result.ok) throw httpError("getTicketDraft", result);
  return result.data;
}

/**
 * Make a card from a chat: POST /api/chats/:id/ticket.
 *
 * @remarks A 400 or 409 resolves its error code and a 404 resolves `chat-gone`, so the dialog can show
 * them. Any other failure resolves no code, which reads as a network failure.
 */
export async function makeTicket(
  id: string,
  request: MakeTicketRequest,
): Promise<MakeTicketResult> {
  try {
    const result = await http<MakeTicketResponse>(
      `/api/chats/${encodeURIComponent(id)}/ticket`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      },
    );
    if (result.ok) {
      return { ok: true, cardId: result.data.cardId, board: result.data.board };
    }
    if (result.status === 404) return { ok: false, error: CHAT_GONE };
    return {
      ok: false,
      error:
        result.status === 400 || result.status === 409 ? result.error : null,
    };
  } catch {
    return { ok: false, error: null };
  }
}
