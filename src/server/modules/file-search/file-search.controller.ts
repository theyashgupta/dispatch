import type { Request, RequestHandler } from "express";
import { parseOrThrow, requireUserFetch } from "../../shared/http/index.js";
import { fileQuerySchema } from "./dto/index.js";
import { searchFiles } from "./file-search.service.js";

export function fileSearchHandlers(
  rootFor: (params: Request["params"]) => string | Promise<string>,
): [RequestHandler, RequestHandler] {
  return [
    requireUserFetch,
    async (req, res) => {
      const { q } = parseOrThrow(fileQuerySchema, req.query);
      const root = await rootFor(req.params);
      res.json(await searchFiles(root, q));
    },
  ];
}
