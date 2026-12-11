import { Router, type Request } from "express";
import type { z } from "zod";
import { httpErrorHandler } from "../../routes/error-handler.js";
import { isLocalRequest } from "../../routes/loopback.js";
import { parseOrThrow } from "../../routes/parse-input.js";
import { getKnownPublicHost } from "../../services/orchestration/tunnel.js";
import {
  InternalError,
  ValidationError,
} from "../../services/domain/errors.js";
import {
  subscribeSchema,
  unsubscribeSchema,
  type PublicKeyResponse,
  type SubscribeResponse,
  type UnsubscribeResponse,
} from "./dto/index.js";
import { readPublicKey, subscribe, unsubscribe } from "./push.service.js";

/**
 * Push subscription routes, mounted behind the single app-level gate hoisted in
 * `bootstrap/index.ts` (never a standalone router). Exposes the VAPID public key and lets a
 * client subscribe/unsubscribe an endpoint-keyed row in the existing `board.db` store. No route
 * here ever reads the client-suppliable Origin request header for the stored `origin` column:
 * `cloudflared`'s `--http-host-header` sentinel rewrites `Host` for tunnel traffic, so
 * `deriveOrigin` below is the only trustworthy source, mirroring `remote-auth-gate.ts`'s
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

/**
 * Derive the trustworthy server-side origin for a request: the loopback `Host` header when local,
 * or the tunnel manager's known public host otherwise. Never reads the client-suppliable Origin
 * request header.
 * @remarks Fails closed on any value that is not a bare host[:port]: the stored origin later
 * becomes a `clients.openWindow` deep-link target, so a poisoned `Host` header must never
 * round-trip into a URL.
 */
function deriveOrigin(req: Request): string | null {
  const host = isLocalRequest(req)
    ? (req.headers.host ?? null)
    : getKnownPublicHost();
  if (
    host == null ||
    !/^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i.test(host)
  ) {
    return null;
  }
  return host;
}

/**
 * Answer `GET /push/public-key`.
 *
 * @remarks Each handler answers a fixed error code on an unexpected throw and logs the message to
 * stderr only, so no stack, path or filesystem-error text reaches the wire.
 */
export function getPublicKey(): PublicKeyResponse {
  try {
    return { publicKey: readPublicKey() };
  } catch (err) {
    console.error("[push] public-key read failed:", (err as Error).message);
    throw new InternalError("push-key-read-failed");
  }
}

/**
 * Answer `POST /push/subscribe` with the origin derived from the request, never from its body.
 */
export function postSubscribe(
  input: z.infer<typeof subscribeSchema>,
  req: Request,
): SubscribeResponse {
  const origin = deriveOrigin(req);
  if (!origin) throw new ValidationError("unknown-origin");

  let stored: boolean;
  try {
    stored = subscribe({ endpoint: input.endpoint, ...input.keys }, origin);
  } catch (err) {
    console.error("[push] subscribe failed:", (err as Error).message);
    throw new InternalError("push-subscribe-failed");
  }
  if (!stored) throw new ValidationError("too-many-subscriptions");
  return { ok: true };
}

/**
 * Answer `POST /push/unsubscribe`.
 */
export function postUnsubscribe(
  input: z.infer<typeof unsubscribeSchema>,
): UnsubscribeResponse {
  try {
    return { ok: true, removed: unsubscribe(input.endpoint) };
  } catch (err) {
    console.error("[push] unsubscribe failed:", (err as Error).message);
    throw new InternalError("push-unsubscribe-failed");
  }
}
