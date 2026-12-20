import { FLIP_BACK_CLEARS_LAST_MARKER } from "../../../shared/column-transitions.js";
import {
  NEEDS_INPUT_MARKER_PREFIX,
  PERMISSION_MARKER_PREFIX,
} from "../../../shared/marker-key.js";
import { PAUSE_TOOL_NAMES } from "../../shared/config/index.js";
import {
  findCard,
  flipBackWithReason,
  forgetMarker,
  markPermission,
  showStatusReason,
} from "./data/index.js";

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
type CloseListener = (sessionId: string, call: string | null) => void;
const closeListeners: CloseListener[] = [];

/** The pane can end a permission without a tool event, including a refusal in the terminal. */
export function onPermissionWaitClosed(listener: CloseListener): void {
  closeListeners.push(listener);
}

const waitKey = (cardId: string, sessionId: string) => `${cardId}:${sessionId}`;

const markerOf = (cardId: string, sessionId: string) =>
  findCard(cardId)?.sessions?.find((s) => s.id === sessionId)?.lastMarker;

const isPermission = (marker: string | undefined) =>
  marker?.startsWith(PERMISSION_MARKER_PREFIX) === true;

export const isPauseMarker = (marker: string | undefined) =>
  [...PAUSE_TOOL_NAMES].some((name) =>
    marker?.startsWith(`${NEEDS_INPUT_MARKER_PREFIX}waiting on ${name} (`),
  );

/** The open permission wait of a session. See docs/adr/permission-waits.md. */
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
      reason: findCard(cardId)?.statusReason ?? "waiting on permission",
      call: null,
      seenInPane: false,
      written: Promise.resolve(),
      before: { held: false },
    });
  return permissionWaits.get(key);
}

/** What held the card before a permission dialog. A dialog after a dialog keeps the first answer. */
function heldBefore(
  cardId: string,
  sessionId: string,
): PermissionWait["before"] {
  const open = permissionWaits.get(waitKey(cardId, sessionId));
  if (open) return open.before;
  const card = findCard(cardId);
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

/** Move the card to Needs input because Claude shows a permission dialog. See docs/adr/permission-waits.md. */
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
  const written = markPermission(cardId, sessionId, reason, key);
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

/** End a question of Claude. See docs/adr/permission-waits.md. */
export async function endQuestion(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const wait = permissionWaitOf(cardId, sessionId);
  const isPause = isPauseMarker(markerOf(cardId, sessionId));
  if (!wait) {
    await flipBackWithReason(cardId, sessionId);
    if (isPause) await forgetMarker(cardId, sessionId);
    return;
  }
  wait.before = { held: false };
  if (!isPause) return;
  await Promise.all([
    findCard(cardId)?.column === "needs_input"
      ? showStatusReason(cardId, wait.reason)
      : undefined,
    forgetMarker(cardId, sessionId, wait.key),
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
  else if (findCard(cardId)?.column === "in_progress")
    await showStatusReason(cardId, refused);
}

export function forgetPermissionWait(
  cardId: string,
  sessionId: string | undefined,
): void {
  if (sessionId !== undefined)
    permissionWaits.delete(waitKey(cardId, sessionId));
}

/** End the wait, move the card back and restore the marker. See docs/adr/permission-waits.md. */
export async function closePermissionWait(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const key = waitKey(cardId, sessionId);
  const wait = permissionWaits.get(key);
  if (wait?.closing) return;
  if (wait) {
    wait.closing = true;
    for (const listener of closeListeners) listener(sessionId, wait.call);
    await wait.written;
    if (permissionWaits.get(key) !== wait) return;
  }
  if (!isPermission(markerOf(cardId, sessionId))) {
    if (permissionWaits.get(key) === wait) permissionWaits.delete(key);
    return;
  }
  const before = wait?.before;
  const inNeedsInput = findCard(cardId)?.column === "needs_input";
  const refused = wait?.refused;
  const moved = !inNeedsInput
    ? undefined
    : before?.held
      ? showStatusReason(cardId, before.reason ?? null)
      : flipBackWithReason(cardId, sessionId, refused);
  await Promise.all([moved, forgetMarker(cardId, sessionId, before?.marker)]);
  if (permissionWaits.get(key) === wait) permissionWaits.delete(key);
}
