import { Router } from "express";
import { httpErrorHandler, parseOrThrow } from "../shared/http/index.js";
import { z } from "zod";
import { fetchLinearImage, ImageProxyError } from "../adapters/image-proxy.js";
import { isLinearUploadUrl } from "../../shared/linear-asset-url.js";
import { InternalError, UpstreamError } from "../shared/errors/index.js";

/** The allowlist is re-validated server-side. See docs/adr/board-secrets.md. */
export const imagesRouter = Router();

const querySchema = z.object(
  {
    url: z.string("invalid-url").refine(isLinearUploadUrl, "invalid-url"),
  },
  "invalid-url",
);

imagesRouter.get("/images", async (req, res) => {
  const { url } = parseOrThrow(querySchema, req.query);
  try {
    await fetchLinearImage(url, res);
  } catch (err) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    throw err instanceof ImageProxyError
      ? new UpstreamError("image-fetch-failed")
      : new InternalError("image-fetch-failed");
  }
});

imagesRouter.use(httpErrorHandler);
