import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";
import { HttpError } from "../errors/index.js";

/**
 * Refuse a call that the Dispatch page in a browser did not make, with 403 `answer-needs-user`.
 *
 * @remarks A browser sets `Sec-Fetch-Site` itself and a page script cannot change it, so a plain
 * `curl` from an agent fails here. A process that forges the header passes: this stops the easy
 * path only, not a deliberate process of the same user.
 */
export function assertUserFetch(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"];
  if (site === "same-origin") return;
  console.warn(
    `[user-fetch] refused ${req.method} ${req.url} sec-fetch-site=${JSON.stringify(site ?? null)}`,
  );
  throw new HttpError(403, "answer-needs-user");
}

/** Express form of {@link assertUserFetch}, for a route that only the user may call. */
export const requireUserFetch: RequestHandler = (req, _res, next) => {
  assertUserFetch(req);
  next();
};
