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
import { supervisorStopped } from "../../modules/card-status/index.js";
import {
  DONE_MARKER_PREFIX,
  NEEDS_INPUT_MARKER_PREFIX,
  PERMISSION_MARKER_PREFIX,
} from "../../../shared/marker-key.js";
import { FLIP_BACK_CLEARS_LAST_MARKER } from "../../../shared/column-transitions.js";
import { PAUSE_TOOL_NAMES } from "../../shared/config/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { loopFilePath } from "../domain/loop-progress.js";
import {
  featureStateFile,
  isPrdModel,
  resumeFilePath,
} from "../domain/prd-progress.js";
import type { ContinueDuty } from "../domain/supervisor-plan.js";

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

export const MOVE_FAILURE_PREFIX = "resume: Did not move to ";
export const RESTART_FAILURE_PREFIX = "resume: Did not restart on ";

export function isAccountChangeFailure(reason: string | undefined): boolean {
  return (
    reason?.startsWith(MOVE_FAILURE_PREFIX) === true ||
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

interface PermissionWait {
  key: string;
  reason: string;
  call: string | null;
  seenInPane: boolean;
  written: Promise<void>;
  refused?: string;
  closing?: boolean;
  before: { marker?: string; reason?: string; held: boolean };
}

const TOOL_NAME = /^[\w.:-]{1,128}$/;
const permissionWaits = new Map<string, PermissionWait>();
let permissionSeq = Date.now();

const waitKey = (cardId: string, sessionId: string) => `${cardId}:${sessionId}`;

const markerOf = (cardId: string, sessionId: string) =>
  store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)?.lastMarker;

const isPermission = (marker: string | undefined) =>
  marker?.startsWith(PERMISSION_MARKER_PREFIX) === true;

/** Whether a marker is the one a pause tool stores when Claude asks a question. */
export const isPauseMarker = (marker: string | undefined) =>
  [...PAUSE_TOOL_NAMES].some((name) =>
    marker?.startsWith(`${NEEDS_INPUT_MARKER_PREFIX}waiting on ${name} (`),
  );

/**
 * The open permission wait of a session, or undefined when it has none.
 *
 * @remarks After a restart the memory is empty, so the stored marker of a card in Needs input
 * brings the wait back, also for a card the user moved. A wait that is closing reads as none and is
 * not rebuilt from its marker, which its queued close still clears.
 */
export function permissionWaitOf(
  cardId: string,
  sessionId: string,
): PermissionWait | undefined {
  const key = waitKey(cardId, sessionId);
  if (permissionWaits.get(key)?.closing) return undefined;
  const stored = markerOf(cardId, sessionId);
  if (!permissionWaits.has(key) && stored !== undefined && isPermission(stored))
    permissionWaits.set(key, {
      key: stored,
      reason: store.getCard(cardId)?.statusReason ?? "waiting on permission",
      call: null,
      seenInPane: false,
      written: Promise.resolve(),
      before: { held: false },
    });
  return permissionWaits.get(key);
}

/** What held the card before a permission dialog; a dialog after a dialog keeps the first answer. */
function heldBefore(
  cardId: string,
  sessionId: string,
): PermissionWait["before"] {
  const open = permissionWaits.get(waitKey(cardId, sessionId));
  if (open) return open.before;
  const card = store.getCard(cardId);
  const marker = markerOf(cardId, sessionId);
  if (
    marker === undefined ||
    isPermission(marker) ||
    (card && FLIP_BACK_CLEARS_LAST_MARKER.includes(card.column))
  )
    return { held: false };
  return {
    marker,
    reason: card?.statusReason,
    held:
      card?.column === "needs_input" &&
      marker.startsWith(NEEDS_INPUT_MARKER_PREFIX),
  };
}

/**
 * Move the card to Needs input because Claude shows a permission dialog.
 *
 * @remarks Each call is a new dialog and sends a new notice. The notice names the tool only, so no
 * part of the command reaches a push message. `call` identifies the tool run that ends the wait.
 */
export async function openPermissionWait(
  cardId: string,
  sessionId: string,
  toolName: unknown,
  call: string | null = null,
): Promise<void> {
  const tool =
    typeof toolName === "string" && TOOL_NAME.test(toolName)
      ? toolName
      : "a tool";
  const before = heldBefore(cardId, sessionId);
  const reason = `waiting on permission for ${tool}`;
  const key = `${PERMISSION_MARKER_PREFIX}${String(++permissionSeq)}`;
  const refused = permissionWaits.get(waitKey(cardId, sessionId))?.refused;
  const written = store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    reason,
    key,
    "status_needs_input",
  );
  permissionWaits.set(waitKey(cardId, sessionId), {
    key,
    reason,
    call,
    seenInPane: false,
    written,
    before,
    refused,
  });
  await written;
}

/**
 * End a question of Claude: move the card back, or hand it to the permission dialog still open.
 *
 * @remarks The marker of the question is cleared, because an old one would stop another session of
 * the card from moving it back.
 */
export async function endQuestion(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const wait = permissionWaitOf(cardId, sessionId);
  const isPause = isPauseMarker(markerOf(cardId, sessionId));
  if (!wait) {
    await store.flipBack(cardId, sessionId);
    if (isPause) await store.clearLastMarker(cardId, sessionId);
    return;
  }
  wait.before = { held: false };
  if (!isPause) return;
  await Promise.all([
    store.getCard(cardId)?.column === "needs_input"
      ? store.setStatusReason(cardId, wait.reason)
      : undefined,
    store.clearLastMarker(cardId, sessionId, wait.key),
  ]);
}

/**
 * Show on the card that the supervisor answered No to a dangerous delete dialog.
 *
 * @remarks An open wait keeps the text until it ends, because the move back clears the reason.
 */
export async function showRefusal(
  cardId: string,
  sessionId: string,
  evidence: string,
): Promise<void> {
  const refused = `Supervisor answered No: ${evidence.replace(/^pane: (?:│ )?/, "")}`;
  const wait = permissionWaitOf(cardId, sessionId);
  if (wait) wait.refused = refused;
  else if (store.getCard(cardId)?.column === "in_progress")
    await store.setStatusReason(cardId, refused);
}

/** Forget the wait of a session without moving its card. */
export function forgetPermissionWait(
  cardId: string,
  sessionId: string | undefined,
): void {
  if (sessionId !== undefined)
    permissionWaits.delete(waitKey(cardId, sessionId));
}

/**
 * End the wait, move the card back and restore the marker that the dialog replaced.
 *
 * @remarks It waits for the queued write of the open, so a request that Claude cancels at once does
 * not leave the card in Needs input. A card that an open question held before the dialog stays. The
 * writes are queued together, so a new dialog cannot land between them.
 */
export async function closePermissionWait(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const key = waitKey(cardId, sessionId);
  const wait = permissionWaits.get(key);
  if (wait?.closing) return;
  await wait?.written;
  if (permissionWaits.get(key) !== wait || wait?.closing) return;
  if (wait) wait.closing = true;
  if (!isPermission(markerOf(cardId, sessionId))) {
    if (permissionWaits.get(key) === wait) permissionWaits.delete(key);
    return;
  }
  const before = wait?.before;
  const inNeedsInput = store.getCard(cardId)?.column === "needs_input";
  const refused = wait?.refused;
  const moved = !inNeedsInput
    ? undefined
    : before?.held
      ? store.setStatusReason(cardId, before.reason ?? null)
      : store.flipBack(cardId, sessionId, refused);
  await Promise.all([
    moved,
    store.clearLastMarker(cardId, sessionId, before?.marker),
  ]);
  if (permissionWaits.get(key) === wait) permissionWaits.delete(key);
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
