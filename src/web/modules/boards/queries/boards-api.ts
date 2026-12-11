import type {
  Board,
  BoardDeletePreview,
  BoardDeleteResult,
  BoardKey,
} from "../../../../shared/types.js";
import {
  policyRefusalText,
  type PolicyPayload,
} from "@/modules/boards/domain/policy-form";
import type {
  BoardRefusal,
  UpdateBoardInput,
} from "../../../../shared/board-create.js";
import { http, httpError } from "@/lib/http";
import {
  boardRequest,
  type BoardRequestResult,
} from "@/queries/board-create-api";

export type BoardWriteResult =
  | { ok: true; board: Board }
  | ({ ok: false } & BoardRefusal);

async function send(url: string, init: RequestInit): Promise<BoardWriteResult> {
  const result = await boardRequest<{ board: Board }>(url, init);
  return result.ok ? { ok: true, board: result.data.board } : result;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Read one board with its resolved folders: GET /api/boards/:key.
 *
 * @remarks A 404 or a 400 resolves `null`: the route reads only the key, so a 400 means the key is
 * not a valid key and no board has it.
 */
export async function getBoardDetail(key: BoardKey): Promise<Board | null> {
  const result = await http<{ board: Board }>(
    `/api/boards/${encodeURIComponent(key)}`,
  );
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) return null;
    throw httpError("getBoardDetail", result);
  }
  return result.data.board;
}

/** Change a board: PATCH /api/boards/:key. */
export async function updateBoard(
  key: BoardKey,
  input: UpdateBoardInput,
): Promise<BoardWriteResult> {
  return send(
    `/api/boards/${encodeURIComponent(key)}`,
    jsonInit("PATCH", input),
  );
}

/** Archive a board: POST /api/boards/:key/archive. */
export async function archiveBoard(key: BoardKey): Promise<BoardWriteResult> {
  return send(`/api/boards/${encodeURIComponent(key)}/archive`, {
    method: "POST",
  });
}

/** Restore an archived board: POST /api/boards/:key/restore. */
export async function restoreBoard(key: BoardKey): Promise<BoardWriteResult> {
  return send(`/api/boards/${encodeURIComponent(key)}/restore`, {
    method: "POST",
  });
}

/** Read what deleting a board removes: GET /api/boards/:key/delete-preview. */
export async function getBoardDeletePreview(
  key: BoardKey,
): Promise<BoardDeletePreview> {
  const result = await http<{ preview: BoardDeletePreview }>(
    `/api/boards/${encodeURIComponent(key)}/delete-preview`,
  );
  if (!result.ok) throw httpError("getBoardDeletePreview", result);
  return result.data.preview;
}

/**
 * Delete an archived board with its cards: DELETE /api/boards/:key.
 *
 * @remarks A refusal and a network failure resolve as `ok: false` with the server copy in `error`.
 */
export async function deleteBoard(
  key: BoardKey,
  deleteWorkspaceFolders: boolean,
): Promise<BoardRequestResult<{ result: BoardDeleteResult }>> {
  return boardRequest<{ result: BoardDeleteResult }>(
    `/api/boards/${encodeURIComponent(key)}`,
    jsonInit("DELETE", { deleteWorkspaceFolders }),
  );
}

export type PolicySaveResult =
  | { ok: true; board: Board }
  | { ok: false; reason: string; code?: string };

/**
 * Save the board policy: PUT /api/boards/:key/policy with the policy fields.
 *
 * @remarks
 * A refusal and a network failure both resolve as `ok: false` with a readable reason, so the form handles one shape.
 */
export async function saveBoardPolicy(
  key: BoardKey,
  policy: PolicyPayload,
): Promise<PolicySaveResult> {
  try {
    const result = await http<{ board: Board }>(
      `/api/boards/${encodeURIComponent(key)}/policy`,
      jsonInit("PUT", policy),
    );
    if (result.ok) return { ok: true, board: result.data.board };
    const detail = (result.body as { reason?: unknown } | null)?.reason;
    return {
      ok: false,
      reason: policyRefusalText(
        result.error,
        typeof detail === "string" ? detail : null,
      ),
      ...(result.error !== null && { code: result.error }),
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "the request failed",
    };
  }
}

export interface ChatMoveSession {
  cardId: string;
  title: string;
}

export type ChatMovesResult =
  | { ok: true; moved: string[]; refused: { cardId: string; error: string }[] }
  | { ok: false };

/** List the idle terminal sessions of a board that can move to chat: GET /api/boards/:key/chat-moves. */
export async function getChatMoves(key: BoardKey): Promise<ChatMoveSession[]> {
  const result = await http<{ sessions: ChatMoveSession[] }>(
    `/api/boards/${encodeURIComponent(key)}/chat-moves`,
  );
  if (!result.ok) throw httpError("getChatMoves", result);
  return result.data.sessions;
}

/**
 * Move the listed sessions of a board to chat: POST /api/boards/:key/chat-moves.
 *
 * @remarks A refusal and a network failure both resolve as `ok: false`, so the caller never has to catch.
 */
export async function postChatMoves(
  key: BoardKey,
  cardIds: string[],
): Promise<ChatMovesResult> {
  try {
    const result = await http<{
      moved: string[];
      refused: { cardId: string; error: string }[];
    }>(
      `/api/boards/${encodeURIComponent(key)}/chat-moves`,
      jsonInit("POST", { cardIds }),
    );
    return result.ok ? { ok: true, ...result.data } : { ok: false };
  } catch {
    return { ok: false };
  }
}
