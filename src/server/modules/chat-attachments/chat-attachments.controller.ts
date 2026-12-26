import { Router } from "express";
import { NotFoundError } from "../../shared/errors/index.js";
import { attachmentParams } from "./dto/index.js";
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
