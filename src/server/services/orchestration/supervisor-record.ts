import path from "node:path";
import { CONTINUE_LEADS } from "../../../shared/dispatch-lines.js";
import type {
  BoardPolicy,
  Card,
  OrchestrationEventKind,
  Session,
  SupervisorStateReason,
} from "../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { DONE_MARKER_PREFIX } from "../../../shared/marker-key.js";
import { supervisorStopped } from "../../modules/card-status/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { loopFilePath } from "../domain/loop-progress.js";
import {
  featureStateFile,
  isPrdModel,
  resumeFilePath,
} from "../domain/prd-progress.js";
import type { ContinueDuty } from "../domain/supervisor-plan.js";

/**
 * Read a session from the board, or `undefined` when its card or the session is gone.
 */
export function sessionOf(
  cardId: string,
  sessionId: string,
): Session | undefined {
  return store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);
}

/** An available move no longer blocks input to the session. */
export function terminalMoveActive(session: Session | undefined): boolean {
  return (
    session?.terminalMove !== undefined &&
    session.terminalMove.phase !== "available"
  );
}

/** The board policy a card works under, or undefined when its board is gone. */
export function cardPolicy(card: Card): BoardPolicy | undefined {
  return store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy;
}

/** Append one supervisor event for a session, a `supervisor_action` row unless another kind is given. */
export function record(
  card: Card,
  session: Session,
  data: Record<string, unknown>,
  kind: OrchestrationEventKind = "supervisor_action",
): void {
  store.appendOrchestrationEvent({
    boardKey: card.boardKey ?? DEFAULT_BOARD_KEY,
    cardId: card.id,
    sessionId: session.id,
    kind,
    data,
    ts: new Date().toISOString(),
  });
}

/**
 * The session root, where claude runs and the loop files live: the session workspace, else the card's.
 *
 * @remarks Never `workspace.folder`: that is the chosen parent folder of the source repositories,
 * not the per-ticket session root.
 */
export function rootOf(card: Card, session: Session): string {
  return session.workspacePath ?? card.workspacePath ?? "";
}

/** The prompt text of one continue duty, pointing a loop at its progress and resume files. */
export function continueText(
  card: Card,
  session: Session,
  duty: ContinueDuty | "resume" | "usage_limit",
): string {
  const lead = CONTINUE_LEADS[duty];
  const slug = card.loopProgress?.slug;
  if (!slug) return `${lead} Continue from where you stopped.`;
  const root = rootOf(card, session);
  const prdFile = card.loopProgress?.prdFile;
  const stateFile =
    prdFile === undefined ? null : featureStateFile(slug, prdFile);
  if (stateFile !== null) {
    return `${lead} Read ${path.join(root, stateFile)} and ${path.join(root, resumeFilePath(slug, prdFile))}, then continue the loop from the lowest phase with no gate=pass line.`;
  }
  if (isPrdModel(card.loopProgress)) {
    return `${lead} Continue from where you stopped.`;
  }
  return `${lead} Read ${path.join(root, loopFilePath(slug, "progress.md"))} and ${path.join(root, loopFilePath(slug, "resume.md"))}, then continue the loop from the recorded position.`;
}

export const TERMINAL_MOVE_PREFIX =
  "resume: Answer in the Terminal tab to finish the move to ";
export const MOVE_FAILURE_PREFIX = "resume: Did not move to ";
export const INCOMPLETE_MOVE_PREFIX = "resume: The move to ";
export const RESTART_FAILURE_PREFIX = "resume: Did not restart on ";

export function isAccountChangeFailure(reason: string | undefined): boolean {
  return (
    reason?.startsWith(TERMINAL_MOVE_PREFIX) === true ||
    reason?.startsWith(MOVE_FAILURE_PREFIX) === true ||
    reason?.startsWith(INCOMPLETE_MOVE_PREFIX) === true ||
    reason?.startsWith(RESTART_FAILURE_PREFIX) === true
  );
}

/** Move a session to `needs_input` with a reason, with its state row, its action row and the card column. */
export async function markNeedsInput(
  card: Card,
  session: Session,
  reason: SupervisorStateReason,
  evidence: string,
): Promise<void> {
  const from =
    store.getCard(card.id)?.sessions?.find((s) => s.id === session.id)?.state ??
    null;
  await store.setSessionStateIfSession(
    card.id,
    session.id,
    "needs_input",
    reason,
  );
  if (reason === "resume_failed" && isAccountChangeFailure(evidence)) {
    await supervisorStopped(
      { cardId: card.id, sessionId: session.id },
      evidence,
    );
  } else {
    await moveToNeedsInput(card, session, evidence);
  }
  record(
    card,
    session,
    { from, to: "needs_input", reason, evidence },
    "supervisor_state",
  );
  record(card, session, { action: "needs_input", reason, evidence });
}

/**
 * Move the live card to the `needs_input` column unless it is already there.
 *
 * @remarks A supervisor stop never replaces the DONE marker of a card whose loop engine is closed or
 * whose loop reads complete, because a frozen pane on a finished loop is not a stop.
 */
export async function moveToNeedsInput(
  card: Card,
  session: Session,
  evidence: string,
): Promise<void> {
  const live = store.getCard(card.id);
  if (live?.column === "needs_input") return;
  if (
    live?.column === "agent_done" &&
    live.lastMarker?.startsWith(DONE_MARKER_PREFIX) &&
    (live.loopProgress?.engine?.closed === true ||
      live.loopProgress?.completion === "complete")
  ) {
    return;
  }
  await supervisorStopped({ cardId: card.id, sessionId: session.id }, evidence);
}

/** Record a failed step, then move the session to `needs_input` with `supervisor_gave_up`. */
export async function giveUp(
  card: Card,
  session: Session,
  data: Record<string, unknown>,
  evidence: string,
): Promise<void> {
  record(card, session, data);
  await markNeedsInput(card, session, "supervisor_gave_up", evidence);
}
