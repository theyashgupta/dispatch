import type { Delivery, QueueRow } from "../../shared/chat-queue.js";
import {
  markExpired,
  type ReadyUpload,
  type UploadedAttachment,
  type SessionAttachmentUpload,
} from "../../shared/session-attachments.js";
import type { TranscriptPage } from "../../shared/transcript-events.js";
import { SERVER_VERSION_HEADER } from "../../shared/server-version.js";
import {
  http,
  httpResult,
  noteServerVersion,
  httpError,
  type ApiResult,
} from "@/lib/http";

type InputResult = "confirmed" | "unconfirmed" | "queued" | QueueRow["state"];
export type SendInputResult =
  | { ok: true; result: InputResult }
  | {
      ok: false;
      status: number;
      error: string | null;
      reason: string | null;
      message?: string;
      file?: string;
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
    markExpired(attachments, result.body);
    const body = result.body as {
      reason?: unknown;
      file?: unknown;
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
      ...(typeof body?.file === "string" ? { file: body.file } : {}),
      ...(typeof message === "string" ? { message } : {}),
    };
  } catch {
    return { ok: false, status: 0, error: null, reason: null };
  }
}

export function removeUpload(id: string) {
  void http<void>("/api/chat-uploads/" + encodeURIComponent(id), {
    method: "DELETE",
  }).catch(() => {});
}

/**
 * Stage a file independently of the chat that will send it.
 * @remarks Adapted from T3 Code attachmentUploadQueue.ts. The XHR deadline is relative to the start of the request.
 */
export async function uploadAttachment(
  file: File,
  signal: AbortSignal,
): Promise<ReadyUpload> {
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  const response = await new Promise<ApiResult<UploadedAttachment> | null>(
    (resolve) => {
      if (signal.aborted) return resolve(null);
      xhr.open(
        "POST",
        "/api/chat-uploads?name=" + encodeURIComponent(file.name),
        true,
      );
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      const stall = 300000;
      const start = performance.now();
      xhr.timeout = stall;
      xhr.upload.addEventListener("progress", () => {
        xhr.timeout = Math.ceil(performance.now() - start) + stall;
      });
      xhr.addEventListener("load", () => {
        noteServerVersion(xhr.getResponseHeader(SERVER_VERSION_HEADER));
        resolve(httpResult<UploadedAttachment>(xhr, xhr.responseText));
      });
      for (const event of ["error", "abort", "timeout"])
        xhr.addEventListener(event, () => resolve(null));
      signal.addEventListener("abort", abort, { once: true });
      xhr.send(file);
    },
  ).finally(() => signal.removeEventListener("abort", abort));
  if (!response)
    throw new Error("Upload interrupted. Check your connection and retry.");
  if (response.ok && response.data?.uploadId) {
    const result = response.data;
    if (result.kind !== "image" || typeof FileReader === "undefined")
      return result;
    const preview = await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === "string" ? reader.result : undefined);
      reader.readAsDataURL(file.slice(0, file.size, result.mime));
    });
    return { ...result, preview };
  }
  if (!response.ok && response.error === "upload-storage-full")
    throw new Error(
      "Upload storage is full. Try a smaller file or wait for uploads to expire after 24 hours.",
    );
  if (response.status === 413)
    throw new Error("File too large. Choose a smaller file.");
  if (response.status === 400)
    throw new Error("File refused. Check the name and contents.");
  throw new Error("Dispatch could not save the file. Retry the upload.");
}
