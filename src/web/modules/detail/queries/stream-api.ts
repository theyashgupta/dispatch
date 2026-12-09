import type {
  SessionModelChoice,
  SessionModelResult,
  SessionModelState,
} from "../../../../shared/session-model.js";
import type {
  StreamAnswer,
  StreamStatus,
} from "../../../../shared/stream-session.js";
import { http, httpError } from "@/lib/http";

export type StreamActionResult =
  | { ok: true }
  | { ok: false; status: number; error: string | null };

/** The base path of a card's stream routes. */
function streamPath(cardId: string): string {
  return `/api/sessions/${encodeURIComponent(cardId)}/stream`;
}

/** The stream status of a card's active session: GET /api/sessions/:cardId/stream. */
export async function getStreamStatus(cardId: string): Promise<StreamStatus> {
  const result = await http<StreamStatus>(streamPath(cardId));
  if (!result.ok) throw httpError("getStreamStatus", result);
  return result.data;
}

/**
 * Send one stream request to the server and resolve a refusal as typed data.
 *
 * @remarks `status` is 0 when the request never got an answer.
 */
async function streamAction<T>(
  url: string,
  method: "POST" | "DELETE",
  body?: unknown,
): Promise<{ ok: true; data: T } | Extract<StreamActionResult, { ok: false }>> {
  try {
    const result = await http<T>(url, {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    return result.ok
      ? { ok: true, data: result.data }
      : { ok: false, status: result.status, error: result.error };
  } catch {
    return { ok: false, status: 0, error: null };
  }
}

/** Answer one open request: POST /api/sessions/:cardId/stream/requests/:requestId. */
export async function postStreamAnswer(
  cardId: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<StreamActionResult> {
  const result = await streamAction(
    `${streamPath(cardId)}/requests/${encodeURIComponent(requestId)}`,
    "POST",
    answer,
  );
  return result.ok ? { ok: true } : result;
}

/** Stop the running turn: POST /api/sessions/:cardId/stream/interrupt. */
export async function postStreamInterrupt(
  cardId: string,
): Promise<
  | { ok: true; interrupted: boolean }
  | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<{ interrupted: boolean } | null>(
    `${streamPath(cardId)}/interrupt`,
    "POST",
  );
  return result.ok
    ? { ok: true, interrupted: result.data?.interrupted === true }
    : result;
}

/** Open the terminal (POST) or return to chat (DELETE): /api/sessions/:cardId/stream/terminal. */
export async function setStreamTerminal(
  cardId: string,
  open: boolean,
): Promise<StreamActionResult> {
  const result = await streamAction(
    `${streamPath(cardId)}/terminal`,
    open ? "POST" : "DELETE",
  );
  return result.ok ? { ok: true } : result;
}

function modelPath(cardId: string): string {
  return `/api/sessions/${encodeURIComponent(cardId)}/model`;
}

/** The model, effort and options of a card's active session: GET /api/sessions/:cardId/model. */
export async function getSessionModel(
  cardId: string,
): Promise<SessionModelState> {
  const result = await http<SessionModelState>(modelPath(cardId));
  if (!result.ok) throw httpError("getSessionModel", result);
  return result.data;
}

/** Choose the model or effort of the next turn: POST /api/sessions/:cardId/model. */
export async function postSessionModel(
  cardId: string,
  choice: SessionModelChoice,
): Promise<
  | { ok: true; result: SessionModelResult }
  | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<{ result: SessionModelResult }>(
    modelPath(cardId),
    "POST",
    choice,
  );
  return result.ok ? { ok: true, result: result.data.result } : result;
}

type MoveToChatResult =
  | { ok: true; queued: boolean }
  | Extract<StreamActionResult, { ok: false }>;

/** Move a live terminal session to chat: POST /api/sessions/:cardId/move-to-chat. */
export async function postMoveToChat(
  cardId: string,
  whenIdle: boolean,
): Promise<MoveToChatResult> {
  const result = await streamAction<{ queued?: boolean } | null>(
    `/api/sessions/${encodeURIComponent(cardId)}/move-to-chat`,
    "POST",
    { whenIdle },
  );
  return result.ok
    ? { ok: true, queued: result.data?.queued === true }
    : result;
}
