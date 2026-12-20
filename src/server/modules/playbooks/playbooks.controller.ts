import { Router } from "express";
import { httpErrorHandler, parseOrThrow } from "../../shared/http/index.js";
import {
  generateSchema,
  pickerQuerySchema,
  slugSchema,
  writeSchema,
  type PlaybookDeleteResponse,
  type PlaybookGenerateResponse,
  type PlaybookWriteResponse,
  type PlaybooksListResponse,
  type PlaybooksPickerResponse,
} from "./dto/index.js";
import {
  createPlaybook,
  updatePlaybook,
  deletePlaybook,
  loadPlaybooks,
  loadPlaybooksForPicker,
  type PlaybookWriteResult,
} from "./playbooks.service.js";
import {
  generatePlaybookDraft,
  SourceUnreadableError,
} from "./playbook-generate.service.js";
import { getOrchestrationConfig } from "../../shared/config/index.js";
import {
  ConflictError,
  HttpError,
  InternalError,
  NotFoundError,
  UpstreamError,
  ValidationError,
} from "../../shared/errors/index.js";

export const playbooksRouter = Router();

/** Map a failed playbook write to the typed error. See docs/adr/playbook-selection.md. */
function toHttpError(
  code: Extract<PlaybookWriteResult, { ok: false }>["error"],
): HttpError {
  switch (code) {
    case "not-found":
      return new NotFoundError(code);
    case "name-exists":
      return new ConflictError(code);
    case "footgun":
      return new ValidationError(code);
  }
}

function writeFailed(): never {
  throw new InternalError("playbook-write-failed");
}

playbooksRouter.get("/playbooks", async (_req, res) => {
  const playbooks = await loadPlaybooks();
  res.status(200).json({ playbooks } satisfies PlaybooksListResponse);
});

playbooksRouter.get("/playbooks/picker", async (req, res) => {
  const { review } = parseOrThrow(pickerQuerySchema, req.query);
  try {
    const { valid, invalid } = await loadPlaybooksForPicker(review);
    const lastUsed = getOrchestrationConfig()?.lastUsedPlaybook ?? null;
    res
      .status(200)
      .json({ valid, invalid, lastUsed } satisfies PlaybooksPickerResponse);
  } catch {
    throw new InternalError("playbook-picker-failed");
  }
});

playbooksRouter.post("/playbooks", async (req, res) => {
  const input = parseOrThrow(writeSchema, req.body);
  const result = await createPlaybook(input).catch(writeFailed);
  if (!result.ok) throw toHttpError(result.error);
  res
    .status(200)
    .json({ playbook: result.playbook } satisfies PlaybookWriteResponse);
});

playbooksRouter.put("/playbooks/:slug", async (req, res) => {
  const slug = parseOrThrow(slugSchema, req.params.slug);
  const input = parseOrThrow(writeSchema, req.body);
  const result = await updatePlaybook(slug, input).catch(writeFailed);
  if (!result.ok) throw toHttpError(result.error);
  res
    .status(200)
    .json({ playbook: result.playbook } satisfies PlaybookWriteResponse);
});

playbooksRouter.delete("/playbooks/:slug", async (req, res) => {
  const slug = parseOrThrow(slugSchema, req.params.slug);
  const result = await deletePlaybook(slug).catch(writeFailed);
  if (!result.ok) throw toHttpError(result.error);
  res.status(200).json({ ok: true } satisfies PlaybookDeleteResponse);
});

let generateInFlight = false;

playbooksRouter.post("/playbooks/generate", async (req, res) => {
  const { direction, sourcePaths = [] } = parseOrThrow(
    generateSchema,
    req.body,
  );
  if (generateInFlight) throw new ConflictError("generate-in-progress");

  generateInFlight = true;
  try {
    const draft = await generatePlaybookDraft({ direction, sourcePaths });
    res.status(200).json({ draft } satisfies PlaybookGenerateResponse);
  } catch (err) {
    if (err instanceof SourceUnreadableError) {
      throw new ValidationError("source-unreadable");
    }
    throw new UpstreamError("generate-failed");
  } finally {
    generateInFlight = false;
  }
});

playbooksRouter.use(httpErrorHandler);
