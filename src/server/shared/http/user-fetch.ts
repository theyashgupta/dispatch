import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";
import { HttpError } from "../errors/index.js";

/**
 * Refuse a call that the Dispatch page in a browser did not make.
 *
 * @remarks A browser sets `Sec-Fetch-Site` itself and a page script cannot change it. A process that forges the header passes.
 */
export function assertUserFetch(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"];
  if (site === "same-origin") return;
  console.warn(
    `[user-fetch] refused ${req.method} ${req.url?.split("?", 1)[0]} sec-fetch-site=${JSON.stringify(site ?? null)}`,
  );
  throw new HttpError(403, "answer-needs-user");
}

export const requireUserFetch: RequestHandler = (req, _res, next) => {
  assertUserFetch(req);
  next();
};
