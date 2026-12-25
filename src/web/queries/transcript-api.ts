import type { Delivery, QueueRow } from "../../shared/chat-queue.js";
import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import type {
  RewindResult,
  TranscriptPage,
} from "../../shared/transcript-events.js";
import { http, httpError } from "@/lib/http";

type InputResult = "confirmed" | "unconfirmed" | "queued" | QueueRow["state"];
export type SendInputResult =
  | { ok: true; result: InputResult }
  | {
      ok: false;
      status: number;
      error: string | null;
      reason: string | null;
      message?: string;
    };

export type ChatOwner = string | { reviewId: string } | { chatId: string };

export function sessionPath(owner: ChatOwner): string {
  if (typeof owner === "string") {
    return `/api/sessions/${encodeURIComponent(owner)}`;
  }
  return "reviewId" in owner
    ? `/api/pr-reviews/${encodeURIComponent(owner.reviewId)}`
    : `/api/chats/${encodeURIComponent(owner.chatId)}`;
}

/**
 * One page of a chat owner's transcript.
 *
 * @remarks With no `before` the server answers the newest page. A card with no transcript yet answers 200 with `found:
 * false`.
 */
export async function getTranscriptPage(
  owner: ChatOwner,
  before?: number,
): Promise<TranscriptPage> {
  const query = before === undefined ? "" : `?before=${before}`;
  const result = await http<TranscriptPage>(
    `${sessionPath(owner)}/transcript${query}`,
  );
  if (!result.ok) throw httpError("getTranscriptPage", result);
  return result.data;
}

/** The SSE URL of a chat owner's transcript changes after `since` within one generation. */
export function transcriptStreamUrl(
  owner: ChatOwner,
  generation: string,
  since: number,
): string {
  return `${sessionPath(owner)}/transcript/stream?generation=${encodeURIComponent(generation)}&since=${since}`;
}

/**
 * Send one message.
 *
 * @remarks A refusal resolves as typed data with the server's `error` code, `reason` and any `message`.
 * `status` is 0 when the request never got an answer. The body has no `attachments` key when none are
 * sent.
 */
export async function postSessionInput(
  owner: ChatOwner,
  text: string,
  attachments: readonly SessionAttachmentUpload[] = [],
  sessionId?: string,
  id?: string,
  delivery?: Delivery,
): Promise<SendInputResult> {
  try {
    const result = await http<{
      result: InputResult;
    }>(`${sessionPath(owner)}/input`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        id,
        delivery,
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(typeof owner === "string" && sessionId !== undefined
          ? { sessionId }
          : {}),
      }),
    });
    if (result.ok) return { ok: true, result: result.data.result };
    const body = result.body as {
      reason?: unknown;
      message?: unknown;
      text?: unknown;
    } | null;
    const message =
      result.error === "resume-refused" ? body?.text : body?.message;
    return {
      ok: false,
      status: result.status,
      error: result.error,
      reason: typeof body?.reason === "string" ? body.reason : null,
      ...(typeof message === "string" ? { message } : {}),
    };
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

export async function postRewind({
  owner,
  ...input
}: {
  owner: ChatOwner;
  sessionId: string;
  messageId: string;
  requestId: string;
}): Promise<{ error: string } | (RewindResult & { error: null })> {
  const ownerId =
    typeof owner === "string"
      ? owner
      : "chatId" in owner
        ? owner.chatId
        : owner.reviewId;
  try {
    const result = await http<RewindResult>("/api/chats/rewind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownerId, ...input }),
    });
    if (result.ok) return { ...result.data, error: null };
    const body = result.body;
    if (
      body &&
      typeof body === "object" &&
      "message" in body &&
      typeof body.message === "string"
    )
      return { error: body.message };
    return {
      error:
        result.error === "session-busy"
          ? "Wait for the turn and queued messages to finish, then try again."
          : "Could not edit this message. Refresh the chat and try again.",
    };
  } catch {
    return { error: "Could not reach Dispatch. Try again." };
  }
}
