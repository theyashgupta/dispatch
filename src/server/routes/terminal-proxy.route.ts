import { Router } from "express";
import type { ErrorRequestHandler, Request, Response } from "express";
import { z } from "zod";
import { parseOrThrow } from "../shared/http/index.js";
import {
  httpForward,
  resolveLiveTtydPort,
} from "../adapters/terminal-proxy.js";
import {
  sessionMarkdownPath,
  sessionScrollback,
} from "../services/orchestration/terminal.js";
import { WEB_DIST_DIR } from "../shared/config/index.js";
import {
  HttpError,
  NotFoundError,
  UpstreamError,
} from "../shared/errors/index.js";

const SCROLLBACK_SEED_LINES = 10000;

const markdownQuerySchema = z.object(
  { path: z.string("invalid-path") },
  "invalid-path",
);

/** Load tmux history before the WebSocket opens (TERM-05). See docs/adr/terminal-scrollback.md. */
async function scrollbackHandler(
  req: Request<{ id: string }>,
  res: Response,
): Promise<void> {
  let history: string | null;
  try {
    history = await sessionScrollback(req.params.id, SCROLLBACK_SEED_LINES);
  } catch (err) {
    console.warn(
      `[terminal] scrollback capture failed for session ${req.params.id}, the client seeds nothing: ${err instanceof Error ? err.message : String(err)}`,
    );
    throw new UpstreamError("scrollback-failed");
  }
  if (history == null) throw new NotFoundError("not-found");
  res.set("Cache-Control", "no-cache");
  res.type("text/plain").send(history);
}

/**
 * Resolve a relative `.md` path Claude printed into the session's workspace, as `{ path }`.
 *
 * @remarks The terminal resolves links on Command-click because the viewer needs an absolute path.
 * Use 404 for unknown sessions, invalid extensions and missing files so the status cannot
 * reveal whether a path outside the workspace exists.
 */
async function markdownHandler(
  req: Request<{ id: string }>,
  res: Response,
): Promise<void> {
  const { path: rel } = parseOrThrow(markdownQuerySchema, req.query);
  let resolved: string | null;
  try {
    resolved = await sessionMarkdownPath(req.params.id, rel);
  } catch {
    throw new NotFoundError("not-found");
  }
  if (resolved == null) throw new NotFoundError("not-found");
  res.set("Cache-Control", "no-store").json({ path: resolved });
}

/**
 * Check access and the live session before serving terminal files (T-72-05, T-S1-02, T-S1-01).
 * See docs/adr/terminal-page.md.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
export const terminalProxyRouter = Router();

terminalProxyRouter.get("/:id/terminal/scrollback", scrollbackHandler);
terminalProxyRouter.get("/:id/terminal/markdown", markdownHandler);

terminalProxyRouter.all("/:id/terminal{/*rest}", (req, res) => {
  const port = resolveLiveTtydPort(req.params.id);
  if (port == null) throw new NotFoundError("not-found");
  if (req.method === "GET") {
    const rest = req.params.rest as string | string[] | undefined;
    const relPath = Array.isArray(rest) ? rest.join("/") : (rest ?? "");
    res.set("Cache-Control", "no-cache");
    res.sendFile(relPath === "" ? "terminal.html" : relPath, {
      root: WEB_DIST_DIR,
    });
    return;
  }
  httpForward(req, res, port);
});

/**
 * End a typed error with its status and an empty body.
 *
 * @remarks Every response of this router is bodyless on failure, so `httpErrorHandler`'s JSON body
 * would change the bytes. An untyped error, or one after headers went out, goes to the default
 * handler.
 */
const bodylessErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (!(err instanceof HttpError) || res.headersSent) {
    next(err);
    return;
  }
  res.status(err.status).end();
};

terminalProxyRouter.use(bodylessErrorHandler);
