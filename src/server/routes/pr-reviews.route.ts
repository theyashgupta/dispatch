import { fileSearchHandlers } from "../modules/file-search/index.js";
import { stopCount, holdBody } from "../modules/chat-queue/index.js";
import { holdStream } from "../services/orchestration/stream-session.js";
import type { InterruptResult } from "../../shared/stream-session.js";
import { Router } from "express";
import { z } from "zod";
import {
  isOrchestratorModel,
  normalizeOrchestratorModel,
} from "../../shared/orchestrator-models.js";
import { THREAD_VERDICTS } from "../../shared/pr-re-review.js";
import {
  CONFIRM_ID_PATTERN,
  isPrNumber,
  isRepoPart,
  isRunId,
  REVIEW_CAP_MAX_USD,
  REVIEW_TEXT_MAX,
  REPLY_MAX,
  SESSION_ID_PATTERN,
} from "../../shared/pr-review.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../shared/types.js";
import { isAccountId } from "../modules/accounts/index.js";
import {
  decideFindings,
  dismissFinding,
  editFindingComment,
  findingCodes,
  getReview,
  listClones,
  listReviews,
  moveReviewAccount,
  postFindings,
  postReReview,
  previewPost,
  recheckFinding,
  reReview,
  reviewChatKey,
  reviewCommandList,
  reviewModelState,
  reviewView,
  runAgain,
  sendReviewInput,
  setCap,
  setReviewModel,
  setThreadVerdict,
  startReview,
  stopReview,
} from "../services/orchestration/pr-review-session.js";
import {
  answerStream,
  streamStatus,
} from "../services/orchestration/stream-session.js";
import { interruptStreamOwner } from "../modules/interrupt/index.js";
import { ownedTranscriptPage } from "../services/orchestration/session-transcript.js";
import { inputBodySchema } from "./session-input.route.js";
import { choiceBodySchema } from "./session-model.route.js";
import { answerSchema, requestIdSchema } from "./session-stream.route.js";
import {
  pageQuerySchema,
  serveTranscriptStream,
} from "./session-transcript.route.js";
import { HttpError, ValidationError } from "../shared/errors/index.js";
import {
  httpErrorHandler,
  parseOrThrow,
  requireUserFetch,
} from "../shared/http/index.js";
import { toHttpError } from "./github.route.js";

const INVALID = "invalid review";

const repoPartSchema = z.string(INVALID).refine(isRepoPart, INVALID);

const runIdSchema = z.string(INVALID).refine(isRunId, INVALID);

const findingIdSchema = z.string(INVALID).min(1, INVALID).max(200, INVALID);

const threadIdSchema = z.string(INVALID).min(1, INVALID).max(200, INVALID);

const THREADS_MAX = 300;

const CAP_RANGE = `The spend cap must be more than $0 and at most $${String(REVIEW_CAP_MAX_USD)}.`;

const capSchema = z
  .number(CAP_RANGE)
  .positive(CAP_RANGE)
  .max(REVIEW_CAP_MAX_USD, CAP_RANGE);

const folderSchema = z
  .string(INVALID)
  .trim()
  .min(1, INVALID)
  .max(4096, INVALID);

const clonesQuerySchema = z.object(
  { owner: repoPartSchema, repo: repoPartSchema },
  INVALID,
);

const paramsSchema = z.object(
  {
    id: z.string(INVALID).regex(SESSION_ID_PATTERN, INVALID),
    runId: runIdSchema.optional(),
    findingId: findingIdSchema.optional(),
    threadId: threadIdSchema.optional(),
  },
  INVALID,
);

const accountIdSchema = z
  .string(INVALID)
  .refine((id) => id === DEFAULT_CLAUDE_ACCOUNT_ID || isAccountId(id), INVALID);

const runFields = {
  model: z
    .string(INVALID)
    .refine(isOrchestratorModel, INVALID)
    .transform(normalizeOrchestratorModel),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"], INVALID),
};
const rerunSchema = z
  .strictObject({ ...runFields, accountId: accountIdSchema }, INVALID)
  .partial()
  .optional();

/**
 * The start body.
 *
 * @remarks A re-review uses no playbook, so only a full review needs one.
 */
const startSchema = z
  .strictObject(
    {
      owner: repoPartSchema,
      repo: repoPartSchema,
      number: z.number(INVALID).refine(isPrNumber, INVALID),
      playbook: z.string(INVALID).max(200, INVALID).optional(),
      replaceRunId: runIdSchema.optional(),
      mode: z.enum(["review", "re-review"], INVALID).optional(),
      ...runFields,
      capUsd: capSchema,
      clonePath: folderSchema.optional(),
      extraRepos: z
        .array(
          z.strictObject(
            {
              path: folderSchema,
              base: z.string(INVALID).min(1, INVALID).max(255, INVALID),
            },
            INVALID,
          ),
          INVALID,
        )
        .max(10, INVALID)
        .optional(),
      accountId: accountIdSchema.optional(),
    },
    INVALID,
  )
  .refine(
    (body) =>
      body.replaceRunId !== undefined ||
      (body.playbook === undefined
        ? body.mode === "re-review"
        : body.playbook.length > 0),
    INVALID,
  )
  .transform((body) => ({ ...body, playbook: body.playbook ?? "" }));

const replySchema = z.strictObject(
  {
    threadId: threadIdSchema,
    body: z
      .string(INVALID)
      .trim()
      .refine((text) => !/^[\s\p{Cf}]*$/u.test(text), "A reply is empty.")
      .max(
        REPLY_MAX,
        `A reply can have at most ${String(REPLY_MAX)} characters.`,
      ),
  },
  INVALID,
);

const reReviewPostSchema = z.strictObject(
  {
    runId: runIdSchema,
    replies: z
      .array(replySchema, INVALID)
      .max(THREADS_MAX, INVALID)
      .refine(
        (list) => new Set(list.map((r) => r.threadId)).size === list.length,
        INVALID,
      ),
    findingIds: z
      .array(findingIdSchema, INVALID)
      .max(200, INVALID)
      .refine((ids) => new Set(ids).size === ids.length, INVALID),
    summary: z.string(INVALID).max(REVIEW_TEXT_MAX, INVALID).optional(),
    event: z.enum(["COMMENT", "APPROVE"], INVALID).optional(),
  },
  INVALID,
);

const verdictSchema = z.strictObject(
  { verdict: z.enum(THREAD_VERDICTS, INVALID).nullable() },
  INVALID,
);

const accountBodySchema = z.strictObject(
  { accountId: accountIdSchema },
  INVALID,
);

/**
 * The post and preview body.
 *
 * @remarks No finding is valid only for an approval. The service refuses an empty COMMENT.
 */
const postSchema = z.strictObject(
  {
    runId: runIdSchema,
    findingIds: z
      .array(findingIdSchema, INVALID)
      .max(200, INVALID)
      .refine((ids) => new Set(ids).size === ids.length, INVALID),
    summary: z.string(INVALID).max(REVIEW_TEXT_MAX, INVALID).optional(),
    event: z.enum(["COMMENT", "APPROVE"], INVALID).optional(),
  },
  INVALID,
);

const postConfirmSchema = postSchema.extend({
  confirmId: z.string(INVALID).regex(CONFIRM_ID_PATTERN, INVALID),
});

const decideSchema = z.strictObject(
  {
    findingIds: z
      .array(findingIdSchema, INVALID)
      .min(1, INVALID)
      .max(200, INVALID),
    decision: z.enum(["keep", "dismiss", "none"], INVALID),
  },
  INVALID,
);

const capBodySchema = z.strictObject({ capUsd: capSchema }, INVALID);

const dismissSchema = z.strictObject(
  { dismissed: z.boolean(INVALID) },
  INVALID,
);

const commentSchema = z.strictObject(
  {
    comment: z
      .string(INVALID)
      .trim()
      .refine((text) => !/^[\s\p{Cf}]*$/u.test(text), "The comment is empty.")
      .max(
        REVIEW_TEXT_MAX,
        `A comment can have at most ${String(REVIEW_TEXT_MAX)} characters.`,
      ),
  },
  INVALID,
);

export const prReviewsRouter = Router();

/**
 * Parse a review body like `parseOrThrow`, but keep the code `invalid review` and answer a rule's text as `message`.
 *
 * @remarks The page shows `message` as is, so a refusal names the rule instead of the bare code.
 */
function parseReviewBody<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const message = result.error.issues[0]?.message;
  throw new ValidationError(
    INVALID,
    message && message !== INVALID ? { message } : undefined,
  );
}

function typed(err: unknown): never {
  throw err instanceof HttpError ? err : toHttpError(err);
}

function findingParams(params: unknown) {
  const p = parseOrThrow(paramsSchema, params);
  return { id: p.id, runId: p.runId ?? "", findingId: p.findingId ?? "" };
}

prReviewsRouter.get("/pr-reviews", async (_req, res) => {
  res.status(200).json((await listReviews()).map(reviewView));
});

prReviewsRouter.get("/pr-review-clones", async (req, res) => {
  const { owner, repo } = parseOrThrow(clonesQuerySchema, req.query);
  res.status(200).json(await listClones(owner, repo));
});

prReviewsRouter.get("/pr-reviews/:id", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  res.status(200).json(reviewView(await getReview(id)));
});

prReviewsRouter.post("/pr-reviews", async (req, res) => {
  const body = parseReviewBody(startSchema, req.body);
  res.status(201).json(reviewView(await startReview(body).catch(typed)));
});

prReviewsRouter.post("/pr-reviews/:id/run-again", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const picks = parseReviewBody(rerunSchema, req.body);
  res.status(200).json(reviewView(await runAgain(id, picks).catch(typed)));
});

prReviewsRouter.post("/pr-reviews/:id/re-review", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const picks = parseReviewBody(rerunSchema, req.body);
  res.status(200).json(reviewView(await reReview(id, picks).catch(typed)));
});

prReviewsRouter.post("/pr-reviews/:id/re-review/post", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const body = parseReviewBody(reReviewPostSchema, req.body);
  res.status(200).json(await postReReview(id, body).catch(typed));
});

prReviewsRouter.put(
  "/pr-reviews/:id/runs/:runId/threads/:threadId/verdict",
  async (req, res) => {
    const p = parseOrThrow(paramsSchema, req.params);
    const { verdict } = parseOrThrow(verdictSchema, req.body);
    res
      .status(200)
      .json(
        await setThreadVerdict(
          p.id,
          p.runId ?? "",
          p.threadId ?? "",
          verdict,
        ).catch(typed),
      );
  },
);

prReviewsRouter.post("/pr-reviews/:id/stop", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  res.status(200).json(reviewView(await stopReview(id, "user").catch(typed)));
});

prReviewsRouter.post("/pr-reviews/:id/cap", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const { capUsd } = parseReviewBody(capBodySchema, req.body);
  res.status(200).json(reviewView(await setCap(id, capUsd).catch(typed)));
});

prReviewsRouter.post("/pr-reviews/:id/account", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const { accountId } = parseReviewBody(accountBodySchema, req.body);
  const outcome = await moveReviewAccount(id, accountId).catch(typed);
  res.status(outcome === "queued" ? 202 : 200).json({ outcome });
});

prReviewsRouter.post(
  "/pr-reviews/:id/runs/:runId/findings/:findingId/recheck",
  async (req, res) => {
    const { id, runId, findingId } = findingParams(req.params);
    await recheckFinding(id, runId, findingId).catch(typed);
    res.status(204).end();
  },
);

prReviewsRouter.get("/pr-reviews/:id/runs/:runId/codes", async (req, res) => {
  const { id, runId } = findingParams(req.params);
  res.status(200).json(await findingCodes(id, runId).catch(typed));
});

prReviewsRouter.post(
  "/pr-reviews/:id/runs/:runId/decisions",
  async (req, res) => {
    const { id, runId } = findingParams(req.params);
    const body = parseOrThrow(decideSchema, req.body);
    res
      .status(200)
      .json(reviewView(await decideFindings(id, runId, body).catch(typed)));
  },
);

prReviewsRouter.post(
  "/pr-reviews/:id/runs/:runId/findings/:findingId/dismiss",
  async (req, res) => {
    const { id, runId, findingId } = findingParams(req.params);
    const { dismissed } = parseOrThrow(dismissSchema, req.body);
    res
      .status(200)
      .json(
        reviewView(
          await dismissFinding(id, runId, findingId, dismissed).catch(typed),
        ),
      );
  },
);

prReviewsRouter.put(
  "/pr-reviews/:id/runs/:runId/findings/:findingId/comment",
  async (req, res) => {
    const { id, runId, findingId } = findingParams(req.params);
    const { comment } = parseReviewBody(commentSchema, req.body);
    res
      .status(200)
      .json(
        reviewView(
          await editFindingComment(id, runId, findingId, comment).catch(typed),
        ),
      );
  },
);

prReviewsRouter.post("/pr-reviews/:id/post-preview", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const body = parseOrThrow(postSchema, req.body);
  res.status(200).json(await previewPost(id, body).catch(typed));
});

prReviewsRouter.post("/pr-reviews/:id/post", async (req, res) => {
  const { id } = parseOrThrow(paramsSchema, req.params);
  const body = parseOrThrow(postConfirmSchema, req.body);
  res.status(200).json(await postFindings(id, body).catch(typed));
});

function reviewId(params: unknown): string {
  return parseOrThrow(paramsSchema, params).id;
}

prReviewsRouter.get("/pr-reviews/:id/stream", async (req, res) => {
  const id = reviewId(req.params);
  res.status(200).json(streamStatus(id, await reviewChatKey(id)));
});

prReviewsRouter.post(
  "/pr-reviews/:id/stream/requests/:requestId",
  requireUserFetch,
  async (req, res) => {
    const id = reviewId(req.params);
    const requestId = parseOrThrow(
      requestIdSchema,
      (req.params as { requestId?: unknown }).requestId,
    );
    const key = await reviewChatKey(id);
    const answer = parseOrThrow(answerSchema, req.body);
    await answerStream(id, key, requestId, answer);
    res.status(204).end();
  },
);

prReviewsRouter.post(
  "/pr-reviews/:id/stream/interrupt",
  requireUserFetch,
  async (req, res) => {
    const id = reviewId(req.params);
    const key = await reviewChatKey(id);
    const input = parseOrThrow(holdBody, req.body ?? {});
    const body: InterruptResult =
      input.force && input.sessionId !== key
        ? { stopped: false, restoreText: null }
        : !input.force && input.holdId
          ? holdStream(id, key, input.holdId)
          : await interruptStreamOwner(
              {
                ownerId: id,
                sessionId: key,
                transcriptKey: key,
              },
              undefined,
              input.force ? input.runId : undefined,
            );
    res.status(200).json(body);
  },
);

prReviewsRouter.post("/pr-reviews/:id/input", async (req, res) => {
  const arrival = stopCount();
  const id = reviewId(req.params);
  const {
    text,
    attachments,
    id: messageId,
    delivery,
  } = parseOrThrow(inputBodySchema, req.body);
  res.status(200).json({
    result: await sendReviewInput(
      id,
      text,
      attachments ?? [],
      messageId,
      arrival,
      delivery,
    ),
  });
});

prReviewsRouter.get(
  "/pr-reviews/:id/files",
  ...fileSearchHandlers(
    async (params) => (await getReview(reviewId(params))).worktreePath,
  ),
);

prReviewsRouter.get("/pr-reviews/:id/commands", async (req, res) => {
  res.status(200).json(await reviewCommandList(reviewId(req.params)));
});

prReviewsRouter.get("/pr-reviews/:id/model", async (req, res) => {
  res.status(200).json(await reviewModelState(reviewId(req.params)));
});

prReviewsRouter.post("/pr-reviews/:id/model", async (req, res) => {
  const id = reviewId(req.params);
  const choice = parseOrThrow(choiceBodySchema, req.body);
  res.status(200).json({ result: await setReviewModel(id, choice) });
});

prReviewsRouter.get("/pr-reviews/:id/transcript", async (req, res) => {
  const key = await reviewChatKey(reviewId(req.params));
  const { before, limit } = parseOrThrow(pageQuerySchema, req.query);
  res.status(200).json(await ownedTranscriptPage(key, { before, limit }));
});

prReviewsRouter.get("/pr-reviews/:id/transcript/stream", async (req, res) => {
  serveTranscriptStream(req, res, await reviewChatKey(reviewId(req.params)));
});

prReviewsRouter.use(httpErrorHandler);
