import type {
  SessionModelChoice,
  SessionModelResult,
  SessionModelState,
} from "../../shared/session-model.js";
import type {
  InterruptResult,
  StreamAnswer,
  StreamStatus,
} from "../../shared/stream-session.js";
import { http, httpError } from "@/lib/http";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

export type StreamActionResult =
  | { ok: true }
  | { ok: false; status: number; error: string | null };

/** The base path of a chat owner's stream routes. */
function streamPath(owner: ChatOwner): string {
  return `${sessionPath(owner)}/stream`;
}

/** The stream status of a chat owner: GET <owner path>/stream. */
export async function getStreamStatus(owner: ChatOwner): Promise<StreamStatus> {
  const result = await http<StreamStatus>(streamPath(owner));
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

/** Answer one open request: POST <owner path>/stream/requests/:requestId. */
export async function postStreamAnswer(
  owner: ChatOwner,
  requestId: string,
  answer: StreamAnswer,
): Promise<StreamActionResult> {
  const result = await streamAction(
    `${streamPath(owner)}/requests/${encodeURIComponent(requestId)}`,
    "POST",
    answer,
  );
  return result.ok ? { ok: true } : result;
}

/** Give a held question back to the terminal: POST <owner path>/stream/requests/:requestId/release. */
export async function postStreamRelease(
  owner: ChatOwner,
  requestId: string,
): Promise<StreamActionResult> {
  const result = await streamAction(
    `${streamPath(owner)}/requests/${encodeURIComponent(requestId)}/release`,
    "POST",
  );
  return result.ok ? { ok: true } : result;
}

/** Stop the running turn: POST <owner path>/stream/interrupt. */
export async function postStreamInterrupt(
  owner: ChatOwner,
): Promise<
  ({ ok: true } & InterruptResult) | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<Partial<InterruptResult> | null>(
    `${streamPath(owner)}/interrupt`,
    "POST",
  );
  return result.ok
    ? {
        ok: true,
        stopped: result.data?.stopped === true,
        restoreText: result.data?.restoreText ?? null,
      }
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

function modelPath(owner: ChatOwner): string {
  return `${sessionPath(owner)}/model`;
}

/** The model, effort and options of a chat owner's session: GET <owner path>/model. */
export async function getSessionModel(
  owner: ChatOwner,
): Promise<SessionModelState> {
  const result = await http<SessionModelState>(modelPath(owner));
  if (!result.ok) throw httpError("getSessionModel", result);
  return result.data;
}

/** Choose the model or effort of the next turn: POST <owner path>/model. */
export async function postSessionModel(
  owner: ChatOwner,
  choice: SessionModelChoice,
): Promise<
  | { ok: true; result: SessionModelResult }
  | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<{ result: SessionModelResult }>(
    modelPath(owner),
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
