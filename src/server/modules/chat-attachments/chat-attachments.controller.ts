import {
  orFail,
  parseOrThrow,
  requireUserFetch,
} from "../../shared/http/index.js";
import {
  removeUpload,
  reserveUpload,
  stageUpload,
  storageFull,
} from "./chat-uploads.service.js";
import { raw, Router, type Request, type RequestHandler } from "express";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_IMAGE_MAX_BYTES,
  sniffAttachment,
} from "../../../shared/session-attachments.js";
import {
  HttpError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import { attachmentParams, uploadQuery, uploadParams } from "./dto/index.js";
import { sessionPicture } from "./chat-attachments.service.js";
export const chatAttachmentsRouter = Router();
chatAttachmentsRouter.get(
  "/chat-attachments/:sessionId/:attachmentId",
  async (req, res) => {
    const params = attachmentParams.safeParse(req.params);
    if (!params.success) throw new NotFoundError("unknown-attachment");
    const picture = await sessionPicture(
      params.data.sessionId,
      params.data.attachmentId,
    );
    if (!picture) throw new NotFoundError("unknown-attachment");
    res
      .set({
        "Content-Type": picture.mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      })
      .send(picture.bytes);
  },
);

const slots = new WeakMap<Request, Awaited<ReturnType<typeof reserveUpload>>>();

function tooLarge() {
  return new HttpError(413, "too-large", {
    reason: "Choose an image up to 10 MiB or another file up to 50 MiB.",
  });
}

/**
 * Select the raw parser limit before buffering the body.
 * @remarks The longest image signature spans twelve bytes. Put them back so the parser counts the complete stream.
 */
export const parseChatUpload: RequestHandler = async (req, res, next) => {
  parseOrThrow(uploadQuery, req.query);
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > SESSION_ATTACHMENT_MAX_BYTES) throw tooLarge();
  if (!declared && !req.headers["transfer-encoding"])
    throw new ValidationError("invalid-attachment", {
      reason: "The file is empty. Choose another file.",
    });
  const slot = await orFail("upload-failed", () =>
    reserveUpload(declared || undefined),
  );
  if (req.destroyed || res.destroyed) return slot.release();
  slots.set(req, slot);
  function release() {
    slots.get(req)?.release();
    slots.delete(req);
  }
  res.once("close", release);
  req.once("aborted", release);
  function fail(error: unknown) {
    release();
    next(error);
  }
  function empty() {
    fail(
      new ValidationError("invalid-attachment", {
        reason: "The file is empty. Choose another file.",
      }),
    );
  }
  function prefix() {
    const head: unknown = req.read(12);
    if (!Buffer.isBuffer(head)) return;
    req.off("readable", prefix);
    req.off("end", empty);
    req.unshift(head);
    const limit =
      sniffAttachment(head)?.kind === "image"
        ? SESSION_IMAGE_MAX_BYTES
        : SESSION_ATTACHMENT_MAX_BYTES;
    if (declared > limit) return fail(tooLarge());
    const parser = raw({
      type: () => true,
      inflate: false,
      limit: Math.min(limit, slot.limit),
    });
    parser(req, res, (error?: unknown) => {
      if (
        error &&
        typeof error === "object" &&
        "type" in error &&
        error.type === "entity.too.large"
      )
        fail(!declared && slot.limit < limit ? storageFull() : tooLarge());
      else if (error) fail(new ValidationError("invalid-attachment"));
      else next();
    });
    req.resume();
  }
  req.once("end", empty);
  req.on("readable", prefix);
};

chatAttachmentsRouter.post("/chat-uploads", async (req, res) => {
  const { name } = parseOrThrow(uploadQuery, req.query);
  const body: unknown = req.body;
  const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
  const slot = slots.get(req);
  slots.delete(req);
  try {
    res.json(
      await orFail("upload-failed", () => stageUpload(name, bytes, slot)),
    );
  } finally {
    slot?.release();
  }
});

chatAttachmentsRouter.delete(
  "/chat-uploads/:id",
  requireUserFetch,
  async (req, res) => {
    const { id } = parseOrThrow(uploadParams, req.params);
    await orFail("upload-failed", () => removeUpload(id));
    res.sendStatus(204);
  },
);
