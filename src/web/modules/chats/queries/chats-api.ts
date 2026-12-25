import type { ProviderModels } from "../../../../shared/model-picker.js";
import type { WorktreeDelete } from "../domain/chat-worktree.js";
import type {
  ChatDetail,
  ChatPermissionMode,
  ChatRepository,
  ChatWorktreeStatus,
  DeleteChatResponse,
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
  branch?: string;
  changed?: number;
}

export type CreateChatResult = { ok: true; chat: ChatDetail } | ChatRefusal;

export type UpdateChatResult = { ok: true; chat: ChatDetail } | ChatRefusal;

export type DeleteChatResult =
  | ({ ok: true } & DeleteChatResponse)
  | ChatRefusal;
export type DeleteChatInput = string | ({ id: string } & WorktreeDelete);

function refusalOf(result: {
  status: number;
  error: string | null;
  body?: unknown;
}): ChatRefusal {
  const body = result.body as {
    reason?: unknown;
    message?: unknown;
    folder?: unknown;
    branch?: unknown;
    changed?: unknown;
  } | null;
  return {
    ok: false,
    status: result.status,
    error: result.error,
    reason: typeof body?.reason === "string" ? body.reason : null,
    ...(typeof body?.message === "string" ? { message: body.message } : {}),
    ...(typeof body?.changed === "number" ? { changed: body.changed } : {}),
    ...(typeof body?.folder === "string" ? { folder: body.folder } : {}),
    ...(typeof body?.branch === "string" ? { branch: body.branch } : {}),
  };
}

export function updateChat(
  id: string,
  request: UpdateChatRequest,
): Promise<UpdateChatResult> {
  return writeDetail(id, { method: "PATCH", request });
}

export function setChatPermissionMode(
  id: string,
  permissionMode: ChatPermissionMode,
) {
  return writeDetail(id, { method: "PUT", request: { permissionMode } });
}

async function writeDetail(
  id: string,
  {
    method,
    request,
  }:
    | { method: "PATCH"; request: UpdateChatRequest }
    | { method: "PUT"; request: { permissionMode: ChatPermissionMode } },
): Promise<UpdateChatResult> {
  const suffix = method === "PUT" ? "/permission-mode" : "";
  try {
    const result = await http<ChatDetail>(
      `/api/chats/${encodeURIComponent(id)}${suffix}`,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      },
    );
    return result.ok ? { ok: true, chat: result.data } : refusalOf(result);
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

/** Delete a chat. See docs/adr/chat-deletion.md. */
export async function deleteChat(
  input: DeleteChatInput,
): Promise<DeleteChatResult> {
  const id = typeof input === "string" ? input : input.id;
  const query =
    typeof input === "string"
      ? ""
      : input.worktree === "keep"
        ? "?worktree=keep"
        : input.discard !== undefined
          ? `?worktree=remove&discard=${encodeURIComponent(input.discard)}`
          : "?worktree=remove";
  try {
    const result = await http<DeleteChatResponse | null>(
      `/api/chats/${encodeURIComponent(id)}${query}`,
      { method: "DELETE" },
    );
    if (result.ok) return { ok: true, ...result.data };
    return result.status === 404 ? { ok: true } : refusalOf(result);
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

export async function getChatScratch(id: string): Promise<ChatScratch> {
  const result = await http<ChatScratch>(
    `/api/chats/${encodeURIComponent(id)}/scratch`,
  );
  if (!result.ok) throw httpError("getChatScratch", result);
  return result.data;
}

export async function getChat(id: string): Promise<ChatDetail> {
  const result = await http<ChatDetail>(`/api/chats/${encodeURIComponent(id)}`);
  if (!result.ok) throw httpError("getChat", result);
  return result.data;
}

/**
 * Make a chat and send its first message.
 *
 * @remarks A refusal resolves as typed data with the server's `error`, `reason` and `message`, so the home input can show it and keep the text. `status` is 0 when the request never got an answer.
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
 * Move a chat onto an account.
 *
 * @remarks A refusal, a lost request or a 2xx with an outcome this client does not know resolves `{ ok: false }` and never throws, so an unknown answer never reads as a move. The server message comes first because it names the account.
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

export async function getChatRepository(
  folder: string,
): Promise<ChatRepository> {
  const result = await http<ChatRepository>(
    `/api/chats/repository?folder=${encodeURIComponent(folder)}`,
  );
  if (!result.ok) throw httpError("getChatRepository", result);
  return result.data;
}

export async function getChatWorktree(id: string): Promise<ChatWorktreeStatus> {
  const result = await http<ChatWorktreeStatus>(
    `/api/chats/${encodeURIComponent(id)}/worktree`,
  );
  if (!result.ok) throw httpError("getChatWorktree", result);
  return result.data;
}

export async function getProviderModels() {
  const result = await http<ProviderModels[]>("/api/providers/models");
  if (!result.ok) throw httpError("getProviderModels", result);
  return result.data;
}
