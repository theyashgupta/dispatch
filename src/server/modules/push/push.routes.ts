import { Router } from "express";
import { httpErrorHandler } from "../../routes/error-handler.js";
import { parseOrThrow } from "../../routes/parse-input.js";
import { subscribeSchema, unsubscribeSchema } from "./dto/push.request.dto.js";
import {
  getPublicKey,
  postSubscribe,
  postUnsubscribe,
} from "./push.controller.js";

/**
 * Push subscription routes, mounted behind the single app-level gate hoisted in
 * `bootstrap/index.ts` (never a standalone router). Exposes the VAPID public key and lets a
 * client subscribe/unsubscribe an endpoint-keyed row in the existing `board.db` store. No route
 * here ever reads the client-suppliable Origin request header for the stored `origin` column:
 * `cloudflared`'s `--http-host-header` sentinel rewrites `Host` for tunnel traffic, so
 * `deriveOrigin` in `push.controller.ts` is the only trustworthy source, mirroring `remote-auth-gate.ts`'s
 * `originMatchesHost` branch structure. Every handler answers a fixed generic error code on an
 * unexpected throw, no stack, path or filesystem-error text on the wire; the error message is
 * logged to stderr only.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export const pushRouter = Router();

pushRouter.get("/push/public-key", (_req, res) => {
  res.status(200).json(getPublicKey());
});

pushRouter.post("/push/subscribe", (req, res) => {
  res
    .status(200)
    .json(postSubscribe(parseOrThrow(subscribeSchema, req.body), req));
});

pushRouter.post("/push/unsubscribe", (req, res) => {
  res
    .status(200)
    .json(postUnsubscribe(parseOrThrow(unsubscribeSchema, req.body)));
});

pushRouter.use(httpErrorHandler);
