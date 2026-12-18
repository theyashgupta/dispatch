import { hash } from "node:crypto";
import type { InterruptResult } from "../../../shared/stream-session.js";
import type { Card, Session } from "../../../shared/types.js";
import {
  readTranscriptFrom,
  readTranscriptLines,
} from "../../shared/claude/index.js";
import { capturePane, sendKeys } from "../../shared/tmux/index.js";
import { permissionDialog } from "../../services/domain/supervisor-state.js";
import { closePermissionWait, settleCard } from "../card-status/index.js";
import { dropQuestions } from "../questions/index.js";
import { transcriptTurnEnded } from "../../services/domain/transcript-turn.js";
import {
  assertKeysAllowed,
  clearChatSend,
  lastChatSend,
  withCardBusy,
} from "../../services/orchestration/session-input.js";
import {
  locateTranscript,
  retractTranscriptLine,
} from "../../services/orchestration/session-transcript.js";
import {
  interruptStreamTurn,
  type StreamInterrupt,
  streamRestoreText,
  streamStatus,
} from "../../services/orchestration/stream-session.js";
import {
  sessionOf,
  terminalMoveActive,
} from "../../services/orchestration/supervisor-record.js";
import { waitFor } from "../../services/orchestration/supervisor-send.js";
import {
  recordedTurnState,
  recordTurnStopped,
} from "../../services/orchestration/session-turn.js";
import {
  claudeTurnWork,
  readInterruptPane,
  restoredDraft,
} from "../providers/index.js";

interface InterruptTarget {
  ownerId: string;
  sessionId: string;
  transcriptKey: string;
}

export const interruptTiming = { waitMs: 5_000, pollMs: 25 };

const NOTHING: InterruptResult = { stopped: false, restoreText: null };
const running = new Set<string>();
const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * Run one interrupt per owner at a time; a second call while one runs stops nothing.
 *
 * @remarks The first call waits for the turn end, so a fast second stop must not write a second
 * control line or key.
 */
async function once(
  ownerId: string,
  run: () => Promise<InterruptResult>,
): Promise<InterruptResult> {
  if (running.has(ownerId)) return NOTHING;
  running.add(ownerId);
  try {
    return await run();
  } finally {
    running.delete(ownerId);
  }
}

/** The tail lines of the transcript behind a key, or none when there is no readable file. */
async function transcriptLines(
  key: string,
  boundary: {
    path: string | null;
    offset: number;
    imageBytes?: number;
  } | null = null,
): Promise<string[]> {
  const where = await locateTranscript(key);
  if (!where?.path) return [];
  const offset = boundary?.path === where.path ? boundary.offset : 0;
  const tail = await readTranscriptLines(
    where.path,
    offset,
    boundary?.imageBytes,
  );
  return tail?.lines ?? [];
}

/**
 * The typed text to give back, and the line it hides, from the transcript after the turn ended.
 *
 * @remarks Text comes back only when Claude did no work and the last real user line is the typed
 * message. Null identifies a system send. For an empty message, the saved paths and image
 * digests must match before the composer can take back the files.
 */
function givenBack(
  target: InterruptTarget,
  lines: string[],
  typed: string | null,
  files: StreamInterrupt["files"] = null,
): string | null {
  if (typed === null) return null;
  const work = claudeTurnWork(lines);
  if (work.worked || work.userId === null) return null;
  if (typed === "") {
    const images = work.userImages ?? [];
    if (
      !files ||
      files.text !== work.userText ||
      files.images.length !== images.length ||
      images.some((image, i) => hash("sha256", image) !== files.images[i])
    )
      return null;
  } else {
    const line = squash(work.userText);
    const sent = squash(typed);
    if (line !== sent && !line.startsWith(`${sent} Attached files:`))
      return null;
  }
  retractTranscriptLine(target.transcriptKey, work.userId);
  return typed;
}

/**
 * Stop the running turn of a stream session and give the unsent text back.
 *
 * @remarks The stop runs under the owner's busy lock, so a send cannot start a turn while it waits.
 * The turn text comes first when Claude did no work, then the typed text of each queued message that
 * the stop dropped, one for each line. On timeout only the dropped queue comes back and the current turn stays visible.
 */
export function interruptStreamOwner(
  target: InterruptTarget,
): Promise<InterruptResult> {
  return once(target.ownerId, () =>
    withCardBusy(target.ownerId, async () => {
      const stop = await interruptStreamTurn(target.ownerId, target.sessionId);
      if (stop === null) return NOTHING;
      const ended = await waitFor(
        () => {
          const status = streamStatus(target.ownerId, target.sessionId);
          return Promise.resolve(!status.alive || status.turn === "idle");
        },
        interruptTiming.waitMs,
        interruptTiming.pollMs,
      );
      const queuedAfterUpload = stop.turnText === "" && stop.dropped.length > 0;
      const first =
        ended && !queuedAfterUpload
          ? givenBack(
              target,
              await transcriptLines(target.transcriptKey, stop.files),
              stop.turnText,
              stop.files,
            )
          : null;
      return {
        stopped: true,
        restoreText: streamRestoreText(target.sessionId, stop, first),
      };
    }),
  );
}

/** Stop the running turn of a card: a stream session through its process, a tmux session with Escape. */
export function interruptCard(
  card: Card,
  session: Session,
): Promise<InterruptResult> {
  return session.runtime === "stream"
    ? interruptStreamOwner({
        ownerId: card.id,
        sessionId: session.id,
        transcriptKey: card.id,
      })
    : interruptPane(card, session);
}

const MAX_CLEARS = 32;

/** A failed capture gives no evidence that a key is safe to send. */
async function readPane(pane: string) {
  const text = await capturePane(pane).catch(() => "");
  return {
    ...readInterruptPane(text),
    permissionDialog: permissionDialog(text) === true,
  };
}

/** Escape can leave a restored prompt or a terminal draft. Move either to chat and clear the box. */
function interruptPane(card: Card, session: Session): Promise<InterruptResult> {
  const tmux = session.tmuxSession;
  const heldForMove = () => terminalMoveActive(sessionOf(card.id, session.id));
  if (!tmux || terminalMoveActive(session) || heldForMove())
    return Promise.resolve(NOTHING);
  const pane = `=${tmux}:`;
  const target = {
    ownerId: card.id,
    sessionId: session.id,
    transcriptKey: card.id,
  };
  return once(card.id, () =>
    withCardBusy(card.id, async () => {
      const before = await readPane(pane);
      assertKeysAllowed(card, session, before);
      if (!before.busy && !before.permissionDialog) return NOTHING;
      const last = lastChatSend(card.id);
      const send = last?.sessionId === session.id ? last : undefined;
      const hook = recordedTurnState(card.id, session.id);
      const path = (await locateTranscript(card.id))?.path;
      const boundary = path ? await readTranscriptFrom(path, 0, 0) : null;
      if (heldForMove()) return NOTHING;
      dropQuestions(session.id);
      await sendKeys(pane, ["Escape"]);
      let current = before;
      const ended = await waitFor(
        async () => {
          current = await readPane(pane);
          if (
            (current.text !== null &&
              (!current.busy || current.text !== before.text)) ||
            (!current.busy && current.interrupted && !before.interrupted) ||
            (hook === "busy" &&
              recordedTurnState(card.id, session.id) === "idle")
          )
            return true;
          if (path && !boundary) return false;
          return transcriptTurnEnded(
            await transcriptLines(
              card.id,
              path && boundary ? { path, offset: boundary.size } : null,
            ),
          );
        },
        interruptTiming.waitMs,
        interruptTiming.pollMs,
      );
      if (!ended) return { stopped: true, restoreText: null };
      await recordTurnStopped(card.id, session.id);
      await closePermissionWait(card.id, session.id);
      await settleCard(card.id, "Stopped by you", "user");
      const draft =
        current.text === null ? null : restoredDraft(current.text, send);
      for (let n = 0; n < MAX_CLEARS && current.text !== null; n++) {
        if (heldForMove()) return { stopped: true, restoreText: null };
        await sendKeys(pane, ["C-u"]);
        current = await readPane(pane);
      }
      clearChatSend(card.id);
      let restoreText = draft;
      if (send && (draft === null || draft === send.text)) {
        const lines = await transcriptLines(card.id, send);
        restoreText = givenBack(target, lines, send.text) ?? draft;
      }
      return { stopped: true, restoreText };
    }),
  );
}
