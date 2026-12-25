import { sessionProvider } from "../../../shared/active-session.js";
import { hash } from "node:crypto";
import type { InterruptResult } from "../../../shared/stream-session.js";
import type { Card, Session } from "../../../shared/types.js";
import { capturePane, sendKeys } from "../../shared/tmux/index.js";
import { forgetImageSend } from "../chat-queue/index.js";
import { permissionDialog } from "../providers/index.js";
import { closePermissionWait, settleCard } from "../card-status/index.js";
import { dropQuestions } from "../questions/index.js";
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
  getHistory,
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

/** Run one interrupt per owner at a time. See docs/adr/interrupt-drafts.md. */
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

interface TranscriptBoundary {
  path: string | null;
  offset: number;
  imageBytes?: number;
}

export async function transcriptLines(
  target: InterruptTarget,
  boundary: TranscriptBoundary | null = null,
): Promise<string[]> {
  return (await readLines(target, boundary)) ?? [];
}

async function readLines(
  target: InterruptTarget,
  boundary: TranscriptBoundary | null,
): Promise<string[] | null> {
  const where = await locateTranscript(target.transcriptKey, target.sessionId);
  if (!where?.path) return boundary?.path ? null : [];
  const offset = boundary?.path === where.path ? boundary.offset : 0;
  const tail = await getHistory(where.provider).readLines(
    where.path,
    offset,
    boundary?.imageBytes,
  );
  return tail?.lines ?? null;
}

/** The typed text to give back. See docs/adr/interrupt-drafts.md. */
function givenBack(
  target: InterruptTarget,
  work: ReturnType<typeof claudeTurnWork>,
  typed: string | null,
  files: StreamInterrupt["files"] = null,
): string | null {
  if (typed === null) return null;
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

/** Stop the running turn of a stream session and give the unsent text back. See docs/adr/interrupt-drafts.md. */
export function interruptStreamOwner(
  target: InterruptTarget,
  checkSession?: () => void,
): Promise<InterruptResult> {
  return once(target.ownerId, () =>
    withCardBusy(target.ownerId, async () => {
      checkSession?.();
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
      let first: string | null = null;
      if (
        ended &&
        stop.turnText !== null &&
        (!queuedAfterUpload || stop.imageMessageId)
      ) {
        const lines = await readLines(target, stop.files);
        if (lines) {
          const work = claudeTurnWork(lines);
          if (stop.imageMessageId && work.userId === null)
            forgetImageSend(target.sessionId, stop.imageMessageId);
          if (!queuedAfterUpload)
            first = givenBack(target, work, stop.turnText, stop.files);
        }
      }
      return {
        stopped: true,
        restoreText: streamRestoreText(target.sessionId, stop, first),
      };
    }),
  );
}

export function interruptCard(
  card: Card,
  session: Session,
  checkSession?: () => void,
): Promise<InterruptResult> {
  return session.runtime === "stream"
    ? interruptStreamOwner(
        {
          ownerId: card.id,
          sessionId: session.id,
          transcriptKey: card.id,
        },
        checkSession,
      )
    : interruptPane(card, session, checkSession);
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
function interruptPane(
  card: Card,
  session: Session,
  checkSession?: () => void,
): Promise<InterruptResult> {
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
      checkSession?.();
      const before = await readPane(pane);
      assertKeysAllowed(card, session, before);
      if (!before.busy && !before.permissionDialog) return NOTHING;
      const last = lastChatSend(card.id);
      const send = last?.sessionId === session.id ? last : undefined;
      const hook = recordedTurnState(card.id, session.id);
      const path = (await locateTranscript(card.id, session.id))?.path;
      const boundary = path
        ? await getHistory(sessionProvider(session)).readFrom(path, 0, 0)
        : null;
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
          return getHistory(sessionProvider(session)).turnEnded(
            await transcriptLines(
              target,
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
        const lines = await transcriptLines(target, send);
        restoreText =
          givenBack(target, claudeTurnWork(lines), send.text) ?? draft;
      }
      return { stopped: true, restoreText };
    }),
  );
}
