import { chatAttachmentsRouter } from "../modules/chat-attachments/index.js";
import { providersRouter } from "../modules/provider-status/index.js";
import { Router } from "express";
import { boardRouter } from "./board.route.js";
import { boardsRouter } from "./boards.route.js";
import { boardPolicyRouter } from "./board-policy.route.js";
import { sessionInputRouter } from "./session-input.route.js";
import { sessionModelRouter } from "./session-model.route.js";
import { sessionTranscriptRouter } from "./session-transcript.route.js";
import { sessionStreamRouter } from "./session-stream.route.js";
import { sessionTerminalRouter } from "./session-terminal.route.js";
import { cardsRouter } from "./cards.route.js";
import { eventsRouter } from "./events.route.js";
import { sseRouter } from "./sse.route.js";
import { hooksRouter } from "./hooks.route.js";
import { setupRouter } from "./setup.route.js";
import { updatesRouter } from "../modules/updates/index.js";
import { updateRouter } from "./update.route.js";
import { imagesRouter } from "./images.route.js";
import { playbooksRouter } from "../modules/playbooks/index.js";
import { remoteRouter } from "./remote.route.js";
import { vaultRouter } from "../modules/vault/index.js";
import { archiveRouter } from "../modules/archive/index.js";
import { sessionsRouter } from "../modules/sessions/index.js";
import { pushRouter } from "../modules/push/index.js";
import { queueRouter } from "../modules/chat-queue/index.js";
import { chatsRouter } from "../modules/chats/index.js";
import { questionsRouter } from "../modules/questions/index.js";
import { viewerRouter } from "./viewer.route.js";
import { accountsRouter } from "./accounts.route.js";
import { itemsRouter } from "./items.route.js";
import { connectionRouter } from "./connection.route.js";
import { githubRouter } from "./github.route.js";
import { prReviewsRouter } from "./pr-reviews.route.js";
import { profileRouter } from "./profile.route.js";
import { linearRouter } from "./linear.route.js";
import { meetingsRouter } from "../modules/meetings/index.js";
import { calendarRouter } from "./calendar.route.js";
import { workspacesRouter } from "./workspaces.route.js";
import { askRouter } from "../modules/ask/index.js";
import { systemRouter } from "./system.route.js";

/**
 * Composition of the sub-routers.
 *
 * @remarks The single enforcement point for every `/api/*` request is the hoisted
 * `remoteAuthRouter`, mounted before the API parsers in `bootstrap/index.ts`, ahead of this
 * router's mount.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export const apiRouter = Router();

apiRouter.use(boardRouter);
apiRouter.use(boardsRouter);
apiRouter.use(boardPolicyRouter);
apiRouter.use(sessionInputRouter);
apiRouter.use(sessionModelRouter);
apiRouter.use(sessionTranscriptRouter);
apiRouter.use(sessionStreamRouter);
apiRouter.use(sessionTerminalRouter);
apiRouter.use(cardsRouter);
apiRouter.use(eventsRouter);
apiRouter.use(sseRouter);
apiRouter.use(hooksRouter);
apiRouter.use(questionsRouter);
apiRouter.use(setupRouter);
apiRouter.use(updatesRouter);
apiRouter.use(updateRouter);
apiRouter.use(imagesRouter);
apiRouter.use(playbooksRouter);
apiRouter.use(remoteRouter);
apiRouter.use(vaultRouter);
apiRouter.use(archiveRouter);
apiRouter.use(pushRouter);
apiRouter.use(sessionsRouter);
apiRouter.use(chatsRouter);
apiRouter.use(chatAttachmentsRouter);
apiRouter.use(queueRouter);
apiRouter.use(viewerRouter);
apiRouter.use(accountsRouter);
apiRouter.use(itemsRouter);
apiRouter.use(connectionRouter);
apiRouter.use(githubRouter);
apiRouter.use(prReviewsRouter);
apiRouter.use(profileRouter);
apiRouter.use(linearRouter);
apiRouter.use(meetingsRouter);
apiRouter.use(calendarRouter);
apiRouter.use(workspacesRouter);
apiRouter.use(askRouter);
apiRouter.use(systemRouter);
apiRouter.use(providersRouter);
