import { Router } from "express";
import { deleteArchivedGroup } from "./archive-delete.service.js";
import {
  deleteBlockedReason,
  listArchived,
  restoreArchived,
} from "./archive.service.js";
import {
  BoardValidationError,
  ConflictError,
  HttpError,
  NotFoundError,
} from "../../shared/errors/index.js";
import { httpErrorHandler, forceBodySchema } from "../../shared/http/index.js";
import {
  INVALID_BOARD,
  archiveListQuerySchema,
  type ArchiveDeleteResponse,
  type ArchiveListResponse,
  type ArchiveRestoreResponse,
} from "./dto/index.js";

/**
 * The archive surface (LOCAL-17): list, restore and hard-delete unwound groups.
 * @remarks Every response passes through `redactArchivedGroup`, so no card snapshot or
 * session record rides the wire; delete targets come from the stored row, never the request body.
 * @see docs/ARCHITECTURE.md#unwind-and-archive
 */
export const archiveRouter = Router();

archiveRouter.get("/archive", (req, res) => {
  const query = archiveListQuerySchema.safeParse(req.query);
  if (!query.success) throw new BoardValidationError(INVALID_BOARD);
  res.status(200).json({
    archived: listArchived(query.data.board),
  } satisfies ArchiveListResponse);
});

archiveRouter.post("/archive/:id/restore", async (req, res) => {
  const result = await restoreArchived(req.params.id);
  if (!result.ok) throw new HttpError(result.status, result.reason);
  res.status(200).json({
    restored: result.card.id,
  } satisfies ArchiveRestoreResponse);
});

archiveRouter.delete("/archive/:id", async (req, res) => {
  const { force } = forceBodySchema.parse(req.body);
  const outcome = await deleteArchivedGroup(req.params.id, force);
  if (outcome === "missing") throw new NotFoundError("unknown archive id");
  if (outcome === "deleted") {
    res
      .status(200)
      .json({ deleted: req.params.id } satisfies ArchiveDeleteResponse);
    return;
  }
  if (outcome === "restored" || outcome === "busy") {
    throw new ConflictError(
      outcome === "restored"
        ? "this group is back on the board"
        : "a delete is already in flight for this group",
      { blocked: false },
    );
  }
  throw new ConflictError(
    deleteBlockedReason(req.params.id) ?? "delete refused",
    {
      blocked: outcome === "blocked",
    },
  );
});

archiveRouter.use(httpErrorHandler);
