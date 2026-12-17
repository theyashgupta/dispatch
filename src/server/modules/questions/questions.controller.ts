import { Router } from "express";
import { resolveHookToken } from "../../services/orchestration/hook-tokens.js";
import { HttpError } from "../../shared/errors/index.js";
import { httpErrorHandler, parseOrThrow } from "../../shared/http/index.js";
import { holdQuestionSchema } from "./dto/index.js";
import { holdQuestion } from "./questions.service.js";

/**
 * Keep the request of the question script open until the chat answers.
 *
 * @remarks The `x-dispatch-token` header is the only identity, as on `/hook/claude`. A 204 and every
 * error code make the script exit with no output. Tokens, payloads and answers are never logged.
 */
export const questionsRouter = Router();

questionsRouter.post("/hook/question", (req, res) => {
  const token = req.headers["x-dispatch-token"];
  const from = typeof token === "string" ? resolveHookToken(token) : undefined;
  if (!from) throw new HttpError(401, "invalid hook token");
  const post = parseOrThrow(holdQuestionSchema, req.body);
  const drop = holdQuestion(from, post, (reply) => {
    if (reply === null) res.status(204).end();
    else res.status(200).json(reply);
  });
  res.on("close", drop);
});

questionsRouter.use(httpErrorHandler);
