import type {
  ChatDetail,
  ChatSummary,
  CreateChatRequest,
} from "../../../../shared/chats.js";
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

/** List the chats, newest message first: GET /api/chats. */
export async function listChats(): Promise<ChatSummary[]> {
  const result = await http<ChatSummary[]>("/api/chats");
  if (!result.ok) throw httpError("listChats", result);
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
    if (result.ok) return { ok: true, chat: result.data };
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
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}
