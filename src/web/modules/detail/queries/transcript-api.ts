import type { SessionAttachmentUpload } from "../../../../shared/session-attachments.js";
import type { TranscriptPage } from "../../../../shared/transcript-events.js";
import { http, httpError } from "@/lib/http";

export type SendInputResult =
  | { ok: true; result: "confirmed" | "unconfirmed" | "queued" }
  | { ok: false; status: number; error: string | null; reason: string | null };

/** The base path of a card's session routes. */
function sessionPath(cardId: string): string {
  return `/api/sessions/${encodeURIComponent(cardId)}`;
}

/**
 * One page of a card's chat transcript: GET /api/sessions/:cardId/transcript.
 *
 * @remarks
 * With no `before` the server answers the newest page. A card with no transcript yet answers 200
 * with `found: false`; any non-2xx throws.
 */
export async function getTranscriptPage(
  cardId: string,
  before?: number,
): Promise<TranscriptPage> {
  const query = before === undefined ? "" : `?before=${before}`;
  const result = await http<TranscriptPage>(
    `${sessionPath(cardId)}/transcript${query}`,
  );
  if (!result.ok) throw httpError("getTranscriptPage", result);
  return result.data;
}

/** The SSE URL of a card's transcript changes after `since` within one generation. */
export function transcriptStreamUrl(
  cardId: string,
  generation: string,
  since: number,
): string {
  return `${sessionPath(cardId)}/transcript/stream?generation=${encodeURIComponent(generation)}&since=${since}`;
}

/**
 * Send one message, with any attachments, to a card's running claude: POST /api/sessions/:cardId/input.
 *
 * @remarks
 * A refusal resolves as typed data with the server's `error` code and `reason`. `status` is 0
 * when the request never got an answer. The body has no `attachments` key when none are sent.
 */
export async function postSessionInput(
  cardId: string,
  text: string,
  attachments: readonly SessionAttachmentUpload[] = [],
): Promise<SendInputResult> {
  try {
    const result = await http<{
      result: "confirmed" | "unconfirmed" | "queued";
    }>(`${sessionPath(cardId)}/input`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        attachments.length === 0 ? { text } : { text, attachments },
      ),
    });
    if (result.ok) return { ok: true, result: result.data.result };
    const reason = (result.body as { reason?: unknown } | null)?.reason;
    return {
      ok: false,
      status: result.status,
      error: result.error,
      reason: typeof reason === "string" ? reason : null,
    };
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}
