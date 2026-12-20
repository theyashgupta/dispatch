import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import type { TranscriptPage } from "../../shared/transcript-events.js";
import { http, httpError } from "@/lib/http";

export type SendInputResult =
  | { ok: true; result: "confirmed" | "unconfirmed" | "queued" }
  | {
      ok: false;
      status: number;
      error: string | null;
      reason: string | null;
      message?: string;
    };

export type ChatOwner = string | { reviewId: string } | { chatId: string };

/** The base path of a chat owner's session routes: a card id, a pull request review or a chat. */
export function sessionPath(owner: ChatOwner): string {
  if (typeof owner === "string") {
    return `/api/sessions/${encodeURIComponent(owner)}`;
  }
  return "reviewId" in owner
    ? `/api/pr-reviews/${encodeURIComponent(owner.reviewId)}`
    : `/api/chats/${encodeURIComponent(owner.chatId)}`;
}

/**
 * One page of a chat owner's transcript: GET <owner path>/transcript.
 *
 * @remarks
 * With no `before` the server answers the newest page. A card with no transcript yet answers 200
 * with `found: false`; any non-2xx throws.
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
 * Send one message, with any attachments, to a chat owner's claude: POST <owner path>/input.
 *
 * @remarks
 * A refusal resolves as typed data with the server's `error` code, `reason` and any `message`. `status` is 0
 * when the request never got an answer. The body has no `attachments` key when none are sent.
 */
export async function postSessionInput(
  owner: ChatOwner,
  text: string,
  attachments: readonly SessionAttachmentUpload[] = [],
): Promise<SendInputResult> {
  try {
    const result = await http<{
      result: "confirmed" | "unconfirmed" | "queued";
    }>(`${sessionPath(owner)}/input`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        attachments.length === 0 ? { text } : { text, attachments },
      ),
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
