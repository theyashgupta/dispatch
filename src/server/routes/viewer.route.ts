import { Router } from "express";
import { z } from "zod";
import { httpErrorHandler, parseOrThrow } from "../shared/http/index.js";
import fsp, { constants as fsConstants } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { getOrchestrationConfig } from "../shared/config/index.js";
import { boardRepository as store } from "../store/board-repository.js";
import { HttpError, NotFoundError } from "../shared/errors/index.js";
import { boardWorkspace } from "../services/domain/board-workspace.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

const MD_EXT = /\.(md|markdown)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

const querySchema = z.object(
  { path: z.string("invalid-path").regex(MD_EXT, "invalid-path") },
  "invalid-path",
);

/**
 * Enforce the Markdown link boundary behind the shared `/api` guard. See docs/adr/viewer-files.md.
 *
 * @remarks A directory swap to a symbolic link after the path check leaves a race that
 * would need per-component `O_NOFOLLOW` to close.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export const viewerRouter = Router();

viewerRouter.get("/viewer/file", async (req, res) => {
  const { path: p } = parseOrThrow(querySchema, req.query);

  let resolved: string;
  try {
    resolved = await fsp.realpath(p);
  } catch {
    throw new NotFoundError("not-found");
  }

  const roots = new Set<string>();
  const configRoot = getOrchestrationConfig()?.workspaceRoot;
  if (configRoot) roots.add(configRoot);
  for (const board of store.listBoards()) {
    const { workspaceRoot } = boardWorkspace(
      board,
      configRoot,
      store.getWorkspaceFolders(board.key).folders,
    );
    if (workspaceRoot) roots.add(workspaceRoot);
  }
  for (const { session } of store.sessionsWithTmux(ALL_BOARDS)) {
    if (session.workspacePath) roots.add(session.workspacePath);
  }

  let contained = false;
  for (const root of roots) {
    let rootReal: string;
    try {
      rootReal = await fsp.realpath(root);
    } catch {
      continue;
    }
    if (resolved === rootReal || resolved.startsWith(rootReal + path.sep)) {
      contained = true;
      break;
    }
  }
  if (!contained) throw new NotFoundError("not-found");

  if (!MD_EXT.test(resolved)) throw new NotFoundError("not-found");

  let fh: FileHandle;
  try {
    fh = await fsp.open(
      resolved,
      fsConstants.O_RDONLY | fsConstants.O_NONBLOCK,
    );
  } catch {
    throw new NotFoundError("not-found");
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new NotFoundError("not-found");
    if (st.size > MAX_BYTES) throw new HttpError(413, "too-large");
    const body = await fh.readFile("utf8");
    res
      .status(200)
      .set("Cache-Control", "no-store")
      .type("text/markdown; charset=utf-8")
      .send(body);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (!res.headersSent) throw new NotFoundError("not-found");
  } finally {
    await fh.close().catch((err: unknown) => {
      if (res.headersSent) throw err;
    });
  }
});

viewerRouter.use(httpErrorHandler);
