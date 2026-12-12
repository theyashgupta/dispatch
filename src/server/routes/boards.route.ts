import { Router } from "express";
import { boardLink } from "../../shared/board-key.js";
import { initBoardRepository } from "../services/orchestration/board-repository-init.js";
import {
  archiveBoard,
  boardCounts,
  createBoard,
  getBoard,
  listBoards,
  resolveOpenBoard,
  restoreBoard,
  updateBoard,
} from "../services/orchestration/boards.js";
import { orchestrationSummary } from "../services/orchestration/orchestration-summary.js";
import {
  boardDeletePreview,
  deleteBoard,
} from "../services/orchestration/board-delete.js";
import {
  createBoardBodySchema,
  deleteBoardBodySchema,
  parseBoardKeyParam,
  orchestrationEventsQuerySchema,
  patchBoardBodySchema,
} from "./boards-schemas.js";
import { httpErrorHandler, parseOrThrow } from "../shared/http/index.js";
import { parseBoardBody } from "./parse-input.js";
import { boardRepository } from "../store/board-repository.js";

export const boardsRouter = Router({ caseSensitive: true });

boardsRouter.get("/boards", async (_req, res) => {
  res.status(200).json(await listBoards());
});

boardsRouter.get("/boards/counts", (_req, res) => {
  res.status(200).json(boardCounts());
});

boardsRouter.post("/boards", async (req, res) => {
  const input = parseBoardBody(createBoardBodySchema, req.body);
  const board = await createBoard(input);
  res.status(201).json({ board, link: boardLink(board.key) });
});

boardsRouter.get("/boards/:key", (req, res) => {
  res.status(200).json({ board: getBoard(parseBoardKeyParam(req.params.key)) });
});

boardsRouter.get("/boards/:key/orchestration", (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  resolveOpenBoard(key);
  res.status(200).json(orchestrationSummary(key));
});

boardsRouter.get("/boards/:key/orchestration/events", (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  const { since, limit } = parseOrThrow(
    orchestrationEventsQuerySchema,
    req.query,
  );
  resolveOpenBoard(key);
  const events =
    since === undefined
      ? boardRepository.listLatestOrchestrationEvents(key, limit)
      : boardRepository.listOrchestrationEvents(key, since, limit);
  res.status(200).json({ events });
});

boardsRouter.patch("/boards/:key", async (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  const patch = parseBoardBody(patchBoardBodySchema, req.body);
  res.status(200).json({ board: await updateBoard(key, patch) });
});

boardsRouter.post("/boards/:key/repositories/init", async (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  res.status(200).json({ board: await initBoardRepository(key) });
});

boardsRouter.post("/boards/:key/archive", async (req, res) => {
  res
    .status(200)
    .json({ board: await archiveBoard(parseBoardKeyParam(req.params.key)) });
});

boardsRouter.post("/boards/:key/restore", async (req, res) => {
  res
    .status(200)
    .json({ board: await restoreBoard(parseBoardKeyParam(req.params.key)) });
});

boardsRouter.get("/boards/:key/delete-preview", async (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  res.status(200).json({ preview: await boardDeletePreview(key) });
});

boardsRouter.delete("/boards/:key", async (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  const opts = parseOrThrow(deleteBoardBodySchema, req.body);
  res.status(200).json({ result: await deleteBoard(key, opts) });
});

boardsRouter.use(httpErrorHandler);
