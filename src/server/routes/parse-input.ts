import type { RequestParamHandler } from "express";
import type { z } from "zod";
import { ValidationError } from "../shared/errors/index.js";
import {
  boardRefusal,
  isStaticBoardVariant,
} from "../services/orchestration/boards.js";
import { boardRepository } from "../store/board-repository.js";

/**
 * Rewrite a redirect card id in the path to the card id.
 *
 * @remarks Handlers and store mutators key on `card.id`. Without this an old link of a moved card would read the card and then write to nothing.
 */
export const canonicalCardParam: RequestParamHandler = (
  req,
  _res,
  next,
  id: string,
  name: string,
) => {
  const card = boardRepository.getCard(id);
  if (card) req.params[name] = card.id;
  next();
};

export function parseBoardBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const message = result.error.issues[0]?.message ?? "invalid";
  throw isStaticBoardVariant(message)
    ? boardRefusal(message)
    : new ValidationError(message);
}
