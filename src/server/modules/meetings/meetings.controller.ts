import { Router, type Request, type Response } from "express";
import { createMeetingItems } from "./meetings.service.js";
import { generateMeetingDrafts } from "./meeting-draft.service.js";
import {
  applyGranolaSettings,
  checkGranolaConnection,
  granolaSettings,
  granolaStatus,
  runGranolaNow,
} from "./granola-round.service.js";
import { patchSourceConfig } from "../../shared/config/index.js";
import {
  readTranscript,
  writeTranscript,
} from "./meeting-transcripts.service.js";
import type { MeetingSourceConfig } from "../../../shared/types.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  UpstreamError,
} from "../../shared/errors/index.js";
import {
  firstLine,
  httpErrorHandler,
  orFail,
  parseOrThrow,
} from "../../shared/http/index.js";
import {
  createItemsBodySchema,
  draftManyBodySchema,
  granolaBodySchema,
  meetingIdSchema,
  type CreateItemsResponse,
  type DraftManyResponse,
  type GranolaCheckResponse,
  type GranolaRunResponse,
  type GranolaStatusResponse,
  type TranscriptResponse,
} from "./dto/index.js";

export const meetingsRouter = Router();

let draftManyInFlight = false;

/**
 * Draft action items from pasted notes, one run at a time, killing the run when the client leaves.
 *
 * @remarks The abort listens on `res`, not `req`: `req` closes as soon as the body is read, which
 * would abort every run at once (the cards.route.ts draft precedent).
 */
async function draftManyHandler(req: Request, res: Response): Promise<void> {
  const { meeting, notes, me } = parseOrThrow(draftManyBodySchema, req.body);
  if (draftManyInFlight) throw new ConflictError("generate-in-progress");

  draftManyInFlight = true;
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const drafts = await generateMeetingDrafts(
      { meeting, notes, me },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    res.status(200).json({
      drafts: drafts.map(({ key, title, description }) => ({
        key,
        title,
        description,
      })),
    } satisfies DraftManyResponse);
  } catch (err) {
    if (controller.signal.aborted) return;
    console.warn("[meetings/draft-many] generation failed:", firstLine(err));
    throw new UpstreamError("generate-failed");
  } finally {
    draftManyInFlight = false;
  }
}

/**
 * Create the kept drafts as meeting items, validating every draft before any write.
 *
 * @remarks The item id is built from the meeting, the day and the key, so repeating a paste
 * updates its rows instead of adding new ones. The notes are stored only after the items are, and
 * a failed store leaves the items in place because they are useful without it.
 */
async function createItemsHandler(req: Request, res: Response): Promise<void> {
  const {
    meeting,
    notes,
    drafts: valid,
  } = parseOrThrow(createItemsBodySchema, req.body);

  const { items, counts } = await orFail(
    "create-failed",
    () => createMeetingItems(meeting, notes, valid),
    "[meetings/items] create failed:",
  );
  const result = {
    created: counts.inserted,
    updated: counts.updated,
    ids: items.map((i) => i.id),
  } satisfies CreateItemsResponse;
  if (notes !== undefined) {
    try {
      await writeTranscript(items[0].meta.meetingId, notes);
    } catch (err) {
      console.warn("[meetings/items] transcript write failed:", firstLine(err));
      throw new InternalError("transcript-write-failed", result);
    }
  }
  res.status(201).json(result);
}

meetingsRouter.post("/cards/draft-many", draftManyHandler);
meetingsRouter.post("/meetings/items", createItemsHandler);

async function readTranscriptHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const id = parseOrThrow(meetingIdSchema, req.query.meetingId);
  const text = await orFail(
    "transcript-read-failed",
    () => readTranscript(id),
    "[meetings/transcript] read failed:",
  );
  if (text === null) throw new NotFoundError("not-found");
  res.json({ text } satisfies TranscriptResponse);
}

meetingsRouter.get("/meetings/transcript", readTranscriptHandler);

/**
 * Save the Granola settings and apply them to the round.
 *
 * @remarks Validated before the write, so a bad body never reaches config.json.
 */
async function putGranolaHandler(req: Request, res: Response): Promise<void> {
  const { enabled, windowHours } = parseOrThrow(granolaBodySchema, req.body);
  const patch: MeetingSourceConfig = {};
  if (enabled !== undefined) patch.enabled = enabled;
  if (windowHours !== undefined) patch.windowHours = windowHours;
  const status = await orFail(
    "settings-failed",
    async () => {
      const previous = granolaSettings();
      patchSourceConfig("meeting", patch);
      await applyGranolaSettings(previous);
      return granolaStatus();
    },
    "[meetings/granola] settings failed:",
  );
  res.json(status satisfies GranolaStatusResponse);
}

meetingsRouter.get("/meetings/granola", (_req, res) => {
  res.json(granolaStatus() satisfies GranolaStatusResponse);
});
meetingsRouter.put("/meetings/granola", putGranolaHandler);
meetingsRouter.post("/meetings/granola/check", async (_req, res) => {
  const check = await orFail(
    "check-failed",
    checkGranolaConnection,
    "[meetings/granola] check failed:",
  );
  res.json(check satisfies GranolaCheckResponse);
});
meetingsRouter.post("/meetings/granola/run", (_req, res) => {
  const result = runGranolaNow();
  if (result !== "started") throw new ConflictError(result);
  res.status(202).json({ running: true } satisfies GranolaRunResponse);
});

meetingsRouter.use(httpErrorHandler);
