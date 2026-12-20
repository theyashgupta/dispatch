import type {
  ChatDetail,
  ChatScratch,
  CreateChatRequest,
  UpdateChatRequest,
} from "../../../../shared/chats.js";
import type { MoveSessionAccountResult } from "../../../../shared/session-account-view.js";
import { http, httpError } from "@/lib/http";

export interface ChatRefusal {
  ok: false;
  status: number;
  error: string | null;
  reason: string | null;
  message?: string;
  folder?: string;
}

export type CreateChatResult = { ok: true; chat: ChatDetail } | ChatRefusal;

export type UpdateChatResult = { ok: true; chat: ChatDetail } | ChatRefusal;

export type DeleteChatResult = { ok: true } | ChatRefusal;

/** The typed refusal of a failed chat call, with the server's `error`, `reason`, `message` and `folder`. */
function refusalOf(result: {
  status: number;
  error: string | null;
  body?: unknown;
}): ChatRefusal {
  const body = result.body as {
    reason?: unknown;
    message?: unknown;
    folder?: unknown;
  } | null;
  return {
    ok: false,
    status: result.status,
    error: result.error,
    reason: typeof body?.reason === "string" ? body.reason : null,
    ...(typeof body?.message === "string" ? { message: body.message } : {}),
    ...(typeof body?.folder === "string" ? { folder: body.folder } : {}),
  };
}

/** Rename, pin or unpin a chat: PATCH /api/chats/:id. A refusal resolves as typed data. */
export async function updateChat(
  id: string,
  request: UpdateChatRequest,
): Promise<UpdateChatResult> {
  try {
    const result = await http<ChatDetail>(
      `/api/chats/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      },
    );
    return result.ok ? { ok: true, chat: result.data } : refusalOf(result);
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

/**
 * Delete a chat: DELETE /api/chats/:id.
 *
 * @remarks A 404 counts as done, because another tab can delete the same chat first.
 */
export async function deleteChat(id: string): Promise<DeleteChatResult> {
  try {
    const result = await http<null>(`/api/chats/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return result.ok || result.status === 404
      ? { ok: true }
      : refusalOf(result);
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

/** Count the files of the scratch folder that a delete removes: GET /api/chats/:id/scratch. */
export async function getChatScratch(id: string): Promise<ChatScratch> {
  const result = await http<ChatScratch>(
    `/api/chats/${encodeURIComponent(id)}/scratch`,
  );
  if (!result.ok) throw httpError("getChatScratch", result);
  return result.data;
}

/** Read one chat: GET /api/chats/:id. */
export async function getChat(id: string): Promise<ChatDetail> {
  const result = await http<ChatDetail>(`/api/chats/${encodeURIComponent(id)}`);
  if (!result.ok) throw httpError("getChat", result);
  return result.data;
}

/**
 * Make a chat and send its first message: POST /api/chats.
 *
 * @remarks A refusal, for example the process cap or low memory, resolves as typed data with the
 * server's `error`, `reason` and `message`, so the home input can show it and keep the text.
 * `status` is 0 when the request never got an answer.
 */
export async function createChat(
  request: CreateChatRequest,
): Promise<CreateChatResult> {
  try {
    const result = await http<ChatDetail>("/api/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return result.ok ? { ok: true, chat: result.data } : refusalOf(result);
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

const MOVE_OUTCOMES = ["moved", "same", "queued"] as const;

const MOVE_FAILED = "Couldn't move the chat.";

/**
 * Move a chat onto an account: POST /api/chats/:id/account.
 *
 * @remarks A refusal, a lost request or a 2xx with an outcome this client does not know resolves
 * `{ ok: false }` and never throws, so an unknown answer never reads as a move. The server message
 * comes first because it names the account.
 */
export async function moveChatAccount(
  id: string,
  accountId: string,
): Promise<MoveSessionAccountResult> {
  try {
    const result = await http<{ outcome?: string } | null>(
      `/api/chats/${encodeURIComponent(id)}/account`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      },
    );
    if (!result.ok) {
      const refusal = refusalOf(result);
      return {
        ok: false,
        error: refusal.error ?? "failed",
        message: refusal.message ?? MOVE_FAILED,
      };
    }
    const outcome = MOVE_OUTCOMES.find((o) => o === result.data?.outcome);
    return outcome === undefined
      ? { ok: false, error: "unconfirmed", message: MOVE_FAILED }
      : { ok: true, outcome };
  } catch {
    return { ok: false, error: "failed", message: MOVE_FAILED };
  }
}
