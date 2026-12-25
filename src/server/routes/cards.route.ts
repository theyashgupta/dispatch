import { agentSessionId } from "../../shared/active-session.js";
import { moveSessionAccount } from "../services/orchestration/session-account-move.js";
import { activeSessionParked } from "../../shared/session-park.js";
import { launchGuard } from "../modules/launch-guard/index.js";
import { resumeParkedSession } from "../modules/sessions/index.js";
import path from "node:path";
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import type { Card } from "../../shared/types.js";
import {
  redactArchivedGroup,
  redactCard,
  boardRepository as store,
} from "../store/board-repository.js";
import { startCardFromDialog } from "../services/orchestration/start-session.js";
import { createAndStartGroup } from "../services/orchestration/group-launch.js";
import { createTicket } from "../services/orchestration/ticket-create.js";
import {
  beginResume,
  reconnectTerminal,
} from "../services/orchestration/resume-session.js";
import {
  pauseCard,
  unpauseCard,
} from "../services/orchestration/pause-card.js";
import { resolveResumeTarget } from "../services/orchestration/resume-target.js";
import { cleanupWorkspace } from "../services/orchestration/cleanup.js";
import {
  actionableCard,
  groupedMemberError,
} from "../services/orchestration/card-target.js";
import { moveCard } from "../services/orchestration/card-move.js";
import { stopDoneSession } from "../services/orchestration/done-stop.js";
import { setCardBlockedBy } from "../services/orchestration/card-blocked-by.js";
import { unwindGroup } from "../modules/archive/index.js";
import { resetCard } from "../services/orchestration/reset.js";
import { runClaude } from "../services/orchestration/run-claude.js";
import { assertClaudeAccount } from "../services/orchestration/session-model.js";
import { moveOrQueue } from "../services/orchestration/session-account-apply.js";
import { editorPath, launchEditor } from "../adapters/editors.js";
import { hasDispatchMarker } from "../modules/playbooks/index.js";
import {
  ConflictError,
  HttpError,
  NotFoundError,
  UpstreamError,
  ValidationError,
} from "../shared/errors/index.js";
import { generateTicketDraft } from "../services/orchestration/ticket-generate.js";
import {
  generateGroupTitlePhrase,
  type GroupTitleMember,
} from "../services/orchestration/group-title-generate.js";
import {
  syncCard,
  syncViaClaude,
} from "../services/orchestration/linear-sync.js";
import {
  assignToMe,
  moveLinearState,
  postComment,
} from "../services/orchestration/linear-outbound.js";
import { attachmentsDir } from "../shared/config/index.js";
import { enabledSource } from "../adapters/source-gateway.js";
import {
  attachmentParamsSchema,
  cardIdParamsSchema,
  cardListQuerySchema,
  blockedByBodySchema,
  commentBodySchema,
  createCardBodySchema,
  createGroupBodySchema,
  draftBodySchema,
  groupTitleBodySchema,
  linearStateBodySchema,
  inboxDismissBodySchema,
  moveBodySchema,
  openEditorBodySchema,
  sessionAccountBodySchema,
  sessionBodySchema,
  sessionPinBodySchema,
  startBodySchema,
  syncBodySchema,
  unwindBodySchema,
} from "./cards-schemas.js";
import {
  httpErrorHandler,
  orFail,
  parseOrThrow,
  forceBodySchema,
} from "../shared/http/index.js";
import { canonicalCardParam } from "./parse-input.js";
import {
  listBoardCards,
  resolveBoard,
  resolveBoardForCreate,
} from "../services/orchestration/boards.js";
import { moveBoardBodySchema, parseBoardParam } from "./boards-schemas.js";
import { moveCardToBoard } from "../services/orchestration/card-board-move.js";

export const cardsRouter = Router();

cardsRouter.param("id", canonicalCardParam);

cardsRouter.post("/cards/:id/move-board", async (req, res) => {
  const { board } = parseOrThrow(moveBoardBodySchema, req.body);
  const card = await moveCardToBoard(req.params.id, board);
  res.status(200).json({ card: redactCard(card) });
});

/** Redact the full card (T-82-03) and every member (T-82-03) with `redactCard`. See docs/adr/card-search-results.md. */
function getCardById(req: Request<{ id: string }>, res: Response): void {
  const { id } = req.params;
  const card = store.getCard(id);
  if (!card) throw new ValidationError(`unknown card id: ${id}`);
  const members =
    card.source === "group" ? store.membersOf(card.id).map(redactCard) : [];
  res.status(200).json({ card: redactCard(card), members });
}

cardsRouter.get("/cards/:id", getCardById);

cardsRouter.post("/cards/:id/restart-session", async (req, res) => {
  const card = store.getCard(req.params.id);
  if (!card) throw new NotFoundError("not-found");
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session?.tmuxSession || session.runtime === "stream")
    throw new ConflictError("no-session");
  const seen: { ready?: boolean } = {};
  const outcome = await orFail("restart-failed", () =>
    moveSessionAccount(
      card.id,
      session.claudeAccountId ?? "default",
      session.id,
      "update restart",
      seen,
    ),
  );
  if (seen.ready === false) throw new ConflictError("restart-failed");
  if (outcome !== "moved")
    throw new ConflictError(outcome === "busy" ? "turn-running" : outcome);
  res.json({ ok: true });
});

cardsRouter.get("/cards", (req, res) => {
  const { key } = resolveBoard(parseBoardParam(req.query));
  res
    .status(200)
    .json(listBoardCards(key, parseOrThrow(cardListQuerySchema, req.query)));
});

cardsRouter.get("/cards/:id/comments", (req, res) => {
  const card = store.getCard(req.params.id);
  if (!card) throw new NotFoundError(`unknown card id: ${req.params.id}`);
  res.status(200).json({ comments: card.comments ?? [] });
});

cardsRouter.post("/cards/:id/comment", async (req, res) => {
  const { body } = parseOrThrow(commentBodySchema, req.body);
  const outcome = await postComment(req.params.id, body);
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);
  res.status(201).json({ ok: true });
});

cardsRouter.post("/cards/:id/assign-me", async (req, res) => {
  const outcome = await assignToMe(req.params.id);
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);
  res.status(204).end();
});

cardsRouter.post("/cards/:id/linear-state", async (req, res) => {
  const { stateId } = parseOrThrow(linearStateBodySchema, req.body);
  const outcome = await moveLinearState(req.params.id, stateId);
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);
  res.status(204).end();
});

cardsRouter.post("/cards/:id/move", async (req, res) => {
  const { column } = parseOrThrow(moveBodySchema, req.body);
  await moveCard(req.params.id, column);
  res.status(204).end();
});

cardsRouter.post("/cards/:id/start", async (req, res) => {
  const { id } = req.params;
  const input = parseOrThrow(startBodySchema, req.body);
  await startCardFromDialog(id, input);
  res.status(202).json({ started: true });
});

async function getResumeTarget(
  req: Request<{ id: string }>,
  res: Response,
): Promise<void> {
  const { id } = parseOrThrow(cardIdParamsSchema, req.params);
  const card = store.getCard(id);
  if (!card) throw new NotFoundError(`unknown card id: ${id}`);
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session) throw new ConflictError("no-session");
  res.status(200).json(await resolveResumeTarget(card, session));
}

cardsRouter.get("/cards/:id/resume-target", getResumeTarget);

cardsRouter.post("/cards/:id/resume", async (req, res) => {
  const { id } = req.params;

  const card = actionableCard(id);

  if (activeSessionParked(card)) {
    await resumeParkedSession(card.id);
    res.status(202).json({ resuming: true });
    return;
  }

  if (!/^[A-Za-z0-9]+-\d+$/.test(card.identifier)) {
    throw new ValidationError(`invalid ticket identifier: ${card.identifier}`);
  }

  if (!card.workspacePath) {
    throw new ValidationError("card has no workspace to resume");
  }

  if (card.tmuxSession) throw new ConflictError("session is already live");

  const activeRecord = card.sessions?.some(
    (s) => s.id === card.activeSessionId,
  );
  if (card.sessionLost !== true && activeRecord !== true) {
    throw new ConflictError("card has no lost session to resume");
  }

  if (store.isStarting(id)) {
    throw new ConflictError("a start is in flight for this card");
  }

  beginResume(card);
  res.status(202).json({ resuming: true });
});

cardsRouter.post("/cards/:id/stop-session", async (req, res) => {
  const { id } = parseOrThrow(cardIdParamsSchema, req.params);
  await stopDoneSession(id);
  res.status(200).json({ stopped: true });
});

cardsRouter.post("/cards/:id/pause", async (req, res) => {
  const { id } = parseOrThrow(cardIdParamsSchema, req.params);
  const card = await pauseCard(id, { by: "user", reason: "paused by user" });
  res.status(200).json(redactCard(card));
});

cardsRouter.post("/cards/:id/unpause", async (req, res) => {
  const { id } = parseOrThrow(cardIdParamsSchema, req.params);
  const card = await unpauseCard(id, { reason: "resumed by user" });
  res.status(200).json(redactCard(card));
});

cardsRouter.post("/cards/:id/terminal", async (req, res) => {
  const { id } = req.params;

  const card = actionableCard(id);

  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  const codex = active?.provider === "codex";
  if (codex && !agentSessionId(active))
    throw new ConflictError("This card has no Codex thread yet.");
  if (
    (!codex && !card.tmuxSession && !activeSessionParked(card)) ||
    !card.activeSessionId
  ) {
    throw new ValidationError("card has no live session");
  }

  if (!/^[A-Za-z0-9]+-\d+$/.test(card.identifier)) {
    throw new ValidationError(`invalid ticket identifier: ${card.identifier}`);
  }

  if (codex) {
    void reconnectTerminal(card.id)
      .catch(() => {
        if (store.getCard(card.id)?.activeSessionId === active.id)
          return store.setTerminalError(card.id, {
            variant: "spawn",
            stderr: "Could not open the Codex terminal.",
          });
      })
      .catch(() => console.warn("Could not record the Codex terminal error."));
  } else if (activeSessionParked(card)) await reconnectTerminal(card.id);
  else void reconnectTerminal(card.id);
  res.status(202).json({ ensuring: true });
});

cardsRouter.post("/cards/:id/run-claude", async (req, res) => {
  const { id } = req.params;

  const card = actionableCard(id);

  if (
    (!card.tmuxSession && !activeSessionParked(card)) ||
    !card.activeSessionId
  ) {
    throw new ValidationError("card has no live session");
  }

  const outcome = await runClaude(card.id);
  if (outcome === "busy" || launchGuard.isRefusal(outcome)) {
    const session = card.sessions?.find((s) => s.id === card.activeSessionId);
    const label = session?.agentLabel;
    const paused = Boolean(card.paused);
    throw new ConflictError(
      launchGuard.launchRefusalText(outcome, label, paused),
    );
  }
  if (outcome === "legacy") {
    throw new ConflictError(
      "this session was started by an older Dispatch; it becomes a shell session after Claude exits and Resume runs",
    );
  }
  if (outcome === "account") {
    throw new ConflictError(
      "the session's Claude account is no longer available",
    );
  }
  if (outcome === "workspace-missing") {
    throw new ConflictError("workspace-missing");
  }
  if (outcome === "no-session") {
    throw new ValidationError("card has no live session");
  }
  res.status(202).json({ launched: true });
});

cardsRouter.post("/cards/:id/session/account", async (req, res) => {
  const { accountId, sessionId, pin, inTerminal } = parseOrThrow(
    sessionAccountBodySchema,
    req.body,
  );
  if (!store.getCard(req.params.id)) throw new NotFoundError("not-found");
  const outcome = await moveOrQueue(req.params.id, accountId, sessionId, {
    pin,
    inTerminal,
  });
  if (outcome === "account") throw new NotFoundError("not-found");
  if (outcome === "queued" || outcome === "waiting") {
    res.status(202).json({ outcome });
    return;
  }
  if (outcome === "moved" || outcome === "same" || outcome === "recorded") {
    res.status(200).json({ outcome });
    return;
  }
  throw new ConflictError(outcome);
});

cardsRouter.put("/cards/:id/session/account-pin", async (req, res) => {
  const { sessionId, pinned } = parseOrThrow(sessionPinBodySchema, req.body);
  const card = store.getCard(req.params.id);
  if (!card) throw new NotFoundError("not-found");
  if (!card.sessions?.some((s) => s.id === sessionId)) {
    throw new ValidationError("invalid sessionId");
  }
  assertClaudeAccount(card.sessions?.find((s) => s.id === sessionId));
  await store.setAccountPinned(card.id, sessionId, pinned);
  res.status(200).json({ pinned });
});

cardsRouter.put("/cards/:id/blocked-by", async (req, res) => {
  const { blockedBy } = parseOrThrow(blockedByBodySchema, req.body);
  const card = await setCardBlockedBy(actionableCard(req.params.id), blockedBy);
  res.status(200).json({ card });
});

cardsRouter.post("/cards/:id/inbox-dismiss", async (req, res) => {
  const { dismissed } = parseOrThrow(inboxDismissBodySchema, req.body);
  const outcome = await store.setInboxDismissed(req.params.id, dismissed);
  if (outcome === "unknown") throw new NotFoundError("not-found");
  if (outcome === "not-in-inbox") throw new ConflictError("not-in-inbox");
  res.status(204).end();
});

cardsRouter.post("/cards/:id/session", async (req, res) => {
  const { id } = req.params;

  const card = actionableCard(id);
  if (card.paused) throw new ConflictError("card-paused");

  const { sessionId } = parseOrThrow(sessionBodySchema, req.body);

  if (!card.sessions?.some((s) => s.id === sessionId)) {
    throw new ValidationError(
      `session ${sessionId} does not resolve for this card`,
    );
  }

  await store.switchActiveSession(id, sessionId);
  res.status(202).json({ switched: true });
});

cardsRouter.post("/cards/:id/open-editor", (req, res) => {
  const { id } = req.params;

  const { editor } = parseOrThrow(openEditorBodySchema, req.body);

  if (editorPath(editor) == null) {
    throw new ValidationError(`editor "${editor}" is not available`);
  }

  const card = actionableCard(id);

  if (!card.workspacePath) throw new ValidationError("card has no workspace");

  void launchEditor(editor, card.workspacePath).catch((err) => {
    console.error(`[open-editor] launch failed for card ${id}:`, err);
  });
  res.status(204).end();
});

cardsRouter.post("/cards/:id/cleanup", (req, res) => {
  const { id } = req.params;

  const card = actionableCard(id);
  if (card.column !== "done") {
    throw new ConflictError("cleanup is only available for Done cards");
  }
  if (store.isStarting(id)) {
    throw new ConflictError("a start is in flight for this card");
  }
  if (store.isCleaningUp(id)) {
    throw new ConflictError("cleanup is already in flight for this card");
  }

  const { force } = forceBodySchema.parse(req.body);
  store.beginCleanup(id);
  void runCleanupFanOut(id, force).finally(() => store.endCleanup(id));
  res.status(202).json({ cleaning: true });
});

/** The card and its session list are re-read fresh on every iteration. See docs/adr/cleanup-outcomes.md. */
async function runCleanupFanOut(id: string, force: boolean): Promise<void> {
  const card = store.getCard(id);
  const sessionIds = (card?.sessions ?? []).map((s) => s.id);
  const targets: (string | undefined)[] =
    sessionIds.length > 0 ? sessionIds : [undefined];
  for (const sid of targets) {
    const fresh = store.getCard(id);
    if (!fresh || fresh.column !== "done") break;
    if (sid !== undefined && !fresh.sessions?.some((s) => s.id === sid))
      continue;
    try {
      await cleanupWorkspace(id, sid, { force });
    } catch (err) {
      console.error(
        `[cleanup] failed for card ${id}, session ${sid ?? "(active)"}:`,
        (err as Error).message,
      );
    }
  }
}

/**
 * `POST /cards/group`: create a group card from To Do members and start its session.
 *
 * @remarks The 202 body passes the card through {@link redactCard}, never the live `Map` entry, so
 * no session `hookToken` reaches the wire. The service owns every guard and their order.
 */
async function createGroupHandler(req: Request, res: Response): Promise<void> {
  const { title, memberIds, playbook, extraDirection, workspace, accountId } =
    parseOrThrow(createGroupBodySchema, req.body);
  const { key: board } = resolveBoardForCreate(parseBoardParam(req.query));
  const card = await createAndStartGroup(
    board,
    { title, memberIds, playbook, workspace },
    { extraDirection, playbook, accountId },
  );
  res.status(202).json({ started: true, card: redactCard(card) });
}

/**
 * Allow a group or any member to request an unwind.
 *
 * @remarks Members return to To Do unless the caller selects the Inbox.
 * Keep the checks in the service so the route only validates input and maps the result.
 * @see docs/ARCHITECTURE.md#unwind-and-archive
 */
async function unwindHandler(req: Request, res: Response): Promise<void> {
  const { id } = req.params as { id: string };
  const { to } = parseOrThrow(unwindBodySchema, req.body);
  const outcome = await unwindGroup(id, to);
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);
  res.status(200).json({ archived: redactArchivedGroup(outcome.row) });
}

cardsRouter.post("/cards/:id/unwind", unwindHandler);

/**
 * Return the card to the Inbox without its session, workspace or local branch.
 *
 * @remarks The service owns the checks and the route maps the result.
 * @see docs/ARCHITECTURE.md#reset
 */
async function resetHandler(req: Request, res: Response): Promise<void> {
  const { id } = req.params as { id: string };
  const outcome = await resetCard(id);
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);
  res.status(200).json({ reset: true });
}

cardsRouter.post("/cards/:id/reset", resetHandler);

cardsRouter.post("/cards/group", createGroupHandler);

/** Module-level single-flight guard for `POST /cards/draft`. See docs/adr/card-generation.md. */
let draftInFlight = false;

cardsRouter.post("/cards/draft", async (req, res) => {
  const { direction, images } = parseOrThrow(draftBodySchema, req.body);

  if (draftInFlight) throw new ConflictError("generate-in-progress");

  draftInFlight = true;
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const draft = await generateTicketDraft(
      direction,
      controller.signal,
      images,
    );
    if (controller.signal.aborted) return;
    res.status(200).json(draft);
  } catch (err) {
    if (controller.signal.aborted) return;
    console.warn("[cards/draft] generation failed:", (err as Error).message);
    throw new UpstreamError("generate-failed");
  } finally {
    draftInFlight = false;
  }
});

interface GroupTitleRun {
  key: string;
  controller: AbortController;
  promise: Promise<string>;
  waiters: number;
}

/** Share one title request for the same member IDs (ORCH-05). See docs/adr/card-generation.md. */
let groupTitleRun: GroupTitleRun | null = null;

cardsRouter.post("/cards/group-title", async (req, res) => {
  const { memberIds } = parseOrThrow(groupTitleBodySchema, req.body);

  const members: GroupTitleMember[] = memberIds
    .map((id) => store.getCard(id))
    .filter((card): card is Card => card !== undefined)
    .map((card) => ({
      identifier: card.identifier,
      title: card.title,
      project: card.project?.name ?? null,
    }));
  if (members.length < 2) throw new ValidationError("invalid-member-ids");

  const key = [...memberIds].sort().join(",");
  if (groupTitleRun !== null && groupTitleRun.key !== key) {
    throw new ConflictError("generate-in-progress");
  }

  if (groupTitleRun === null) {
    const controller = new AbortController();
    const started: GroupTitleRun = {
      key,
      controller,
      waiters: 0,
      promise: generateGroupTitlePhrase(members, controller.signal),
    };
    void started.promise
      .catch(() => undefined)
      .finally(() => {
        if (groupTitleRun === started) groupTitleRun = null;
      });
    groupTitleRun = started;
  }

  const run = groupTitleRun;
  run.waiters++;
  let disconnected = false;
  res.on("close", () => {
    if (res.writableEnded) return;
    disconnected = true;
    run.waiters--;
    if (run.waiters > 0) return;
    run.controller.abort();
    if (groupTitleRun === run) groupTitleRun = null;
  });

  try {
    const phrase = await run.promise;
    if (disconnected) return;
    res.status(200).json({ phrase });
  } catch (err) {
    if (disconnected) return;
    console.warn(
      "[cards/group-title] generation failed:",
      (err as Error).message,
    );
    throw new UpstreamError("generate-failed");
  }
});

cardsRouter.post("/cards", async (req, res) => {
  const { title, fullDescription, images } = parseOrThrow(
    createCardBodySchema,
    req.body,
  );
  const { key: board } = resolveBoardForCreate(parseBoardParam(req.query));

  const card = await createTicket(board, { title, fullDescription, images });
  res.status(201).json(redactCard(card));
});

/**
 * Serve one stored attachment from the card's own folder.
 *
 * @remarks Both params are regex-checked, the resolved path must stay under the card folder, and
 * the file is sent with the `root` option, so the request can never name a path outside
 * `attachmentsDir(id)`.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
function serveAttachment(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const { id, name } = parseOrThrow(attachmentParamsSchema, req.params);
  const dir = attachmentsDir(id);
  const file = path.resolve(dir, name);
  if (!file.startsWith(dir + path.sep)) {
    throw new ValidationError("invalid-attachment");
  }
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Cache-Control": "private, max-age=31536000, immutable",
  });
  res.sendFile(path.basename(file), { root: dir, dotfiles: "deny" }, (err) => {
    if (err && !res.headersSent) next(new NotFoundError("not-found"));
  });
}

cardsRouter.get("/cards/:id/attachments/:name", serveAttachment);

/**
 * Adoption-time footgun screen (RESEARCH pitfall 4): the adopted title/description come back from
 * Linear's canonical copy, which could theoretically carry the reserved marker (e.g. a
 * pre-existing issue found via the idempotency search). A field carrying it falls back to the
 * card's current local value. The issue already exists, so keep its identity even if a field is unsafe.
 */
function screenAdoptedFields(
  result: {
    identifier: string;
    url: string;
    issueId: string;
    title: string;
    description: string;
  },
  card: Card,
): {
  identifier: string;
  url: string;
  issueId: string;
  title: string;
  description: string;
} {
  return {
    identifier: result.identifier,
    url: result.url,
    issueId: result.issueId,
    title: hasDispatchMarker(result.title) ? card.title : result.title,
    description: hasDispatchMarker(result.description)
      ? (card.description ?? "")
      : result.description,
  };
}

/** Use `redactCard` after Linear adoption to keep the hook token private. See docs/adr/card-sync.md. */
async function syncLinearHandler(
  req: Request<{ id: string }>,
  res: Response,
): Promise<void> {
  const { id } = req.params;
  const target = parseOrThrow(syncBodySchema, req.body);

  const card = store.getCard(id);
  if (!card) throw new NotFoundError(`unknown card id: ${id}`);
  const groupError = groupedMemberError(card);
  if (groupError != null) throw new ConflictError(groupError);

  if ((card.source ?? "linear") !== "local") {
    throw new ConflictError("only local tickets can be synced to Linear");
  }

  if (store.isSyncing(id)) {
    throw new ConflictError("a sync is already in flight for this card");
  }

  const viaClaude = syncViaClaude();
  if (!target && !viaClaude) throw new ValidationError("teamId is required");
  if (!viaClaude && !enabledSource("linear")?.createIssue) {
    throw new ConflictError("Linear is not connected");
  }

  store.beginSync(id);
  void store.setSyncing(id, true);

  try {
    const result = await syncCard(
      {
        id: card.id,
        title: card.title,
        description: card.description,
        priority: card.priority,
      },
      target,
    );

    const adopted = screenAdoptedFields(result, card);
    await store.adoptLinearIdentity(id, adopted);
    const updated = store.getCard(id);
    res.status(200).json(updated ? redactCard(updated) : undefined);
  } catch (err) {
    console.warn(
      `[sync-linear] failed for card ${id}:`,
      (err as Error).message,
    );
    await store.recordSyncError(
      id,
      "Sync to Linear failed. Retrying is safe, no duplicate will be created.",
    );
    throw new UpstreamError("sync-failed");
  } finally {
    store.endSync(id);
  }
}

cardsRouter.post("/cards/:id/sync-linear", syncLinearHandler);

cardsRouter.use(httpErrorHandler);
