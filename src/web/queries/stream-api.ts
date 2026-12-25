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
  | { ok: false; status: number; error: string | null; message?: string };

function streamPath(owner: ChatOwner): string {
  return `${sessionPath(owner)}/stream`;
}

export async function getStreamStatus(
  owner: ChatOwner,
  sessionId?: string,
  init?: Pick<RequestInit, "signal">,
): Promise<StreamStatus> {
  const result = await http<StreamStatus>(streamPath(owner), init);
  if (!result.ok) throw httpError("getStreamStatus", result);
  if (
    sessionId !== undefined &&
    result.data.sessionId !== undefined &&
    result.data.sessionId !== sessionId
  )
    throw new Error("session-changed");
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
    if (result.ok) return { ok: true, data: result.data };
    const message = (result.body as { message?: unknown } | null)?.message;
    return {
      ok: false,
      status: result.status,
      error: result.error,
      ...(typeof message === "string" ? { message } : {}),
    };
  } catch {
    return { ok: false, status: 0, error: null };
  }
}

function cardBody(
  owner: ChatOwner,
  body: StreamAnswer | SessionModelChoice,
  sessionId?: string,
) {
  return typeof owner === "string" && sessionId !== undefined
    ? { ...body, sessionId }
    : body;
}

export async function postStreamAnswer(
  owner: ChatOwner,
  requestId: string,
  answer: StreamAnswer,
  sessionId?: string,
): Promise<StreamActionResult> {
  const result = await streamAction(
    `${streamPath(owner)}/requests/${encodeURIComponent(requestId)}`,
    "POST",
    cardBody(owner, answer, sessionId),
  );
  return result.ok ? { ok: true } : result;
}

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

export async function postStreamInterrupt(
  owner: ChatOwner,
  sessionId?: string,
  holdId?: string,
  runId?: string,
): Promise<
  ({ ok: true } & InterruptResult) | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<Partial<InterruptResult> | null>(
    `${streamPath(owner)}/interrupt`,
    "POST",
    runId !== undefined
      ? { sessionId, force: true, runId }
      : typeof owner === "string" && sessionId !== undefined
        ? { sessionId }
        : holdId
          ? { holdId }
          : undefined,
  );
  return result.ok
    ? {
        ok: true,
        stopped: result.data?.stopped === true,
        restoreText: result.data?.restoreText ?? null,
      }
    : result;
}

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

export async function getSessionModel(
  owner: ChatOwner,
): Promise<SessionModelState> {
  const result = await http<SessionModelState>(modelPath(owner));
  if (!result.ok) throw httpError("getSessionModel", result);
  return result.data;
}

export async function postSessionModel(
  owner: ChatOwner,
  choice: SessionModelChoice,
  sessionId?: string,
): Promise<
  | { ok: true; result: SessionModelResult }
  | Extract<StreamActionResult, { ok: false }>
> {
  const result = await streamAction<{ result: SessionModelResult }>(
    modelPath(owner),
    "POST",
    cardBody(owner, choice, sessionId),
  );
  return result.ok ? { ok: true, result: result.data.result } : result;
}

type MoveToChatResult =
  | { ok: true; queued: boolean }
  | Extract<StreamActionResult, { ok: false }>;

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
