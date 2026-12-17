import type { InterruptResult } from "../../../shared/stream-session.js";
import type { Card, Session } from "../../../shared/types.js";
import { readTranscriptLines } from "../../shared/claude/index.js";
import { capturePane, sendKeys } from "../../shared/tmux/index.js";
import { dropQuestions, questionOpen } from "../questions/index.js";
import { inputBoxText } from "../../services/domain/supervisor-state.js";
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
  streamStatus,
} from "../../services/orchestration/stream-session.js";
import { waitFor } from "../../services/orchestration/supervisor-send.js";
import {
  liveTurnState,
  paneTurnState,
  recordTurnStopped,
} from "../../services/orchestration/session-turn.js";
import { claudeTurnWork } from "./utils/index.js";

export interface InterruptTarget {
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
async function transcriptLines(key: string): Promise<string[]> {
  const where = await locateTranscript(key);
  const tail =
    where?.path == null ? null : await readTranscriptLines(where.path);
  return tail?.lines ?? [];
}

/**
 * The typed text to give back, and the line it hides, from the transcript after the turn ended.
 *
 * @remarks Text comes back only when Claude did no work and the last real user line is the typed
 * message. A ticket prompt or a supervisor send has no typed text, so it never matches. The stream
 * body, with its saved file paths, is never read here.
 */
function givenBack(
  target: InterruptTarget,
  lines: string[],
  typed: string | null | undefined,
): string | null {
  const work = claudeTurnWork(lines);
  if (typed == null || typed === "" || work.worked || work.userId === null)
    return null;
  const line = squash(work.userText);
  const sent = squash(typed);
  if (line !== sent && !line.startsWith(`${sent} Attached files:`)) return null;
  retractTranscriptLine(target.transcriptKey, work.userId);
  return typed;
}

/**
 * Stop the running turn of a stream session and give the unsent text back.
 *
 * @remarks The stop runs under the owner's busy lock, so a send cannot start a turn while it waits.
 * The turn text comes first when Claude did no work, then the typed text of each queued message that
 * the stop dropped, one for each line. A turn that does not end in time gives no text and hides nothing.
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
      if (!ended) return { stopped: true, restoreText: null };
      const first = givenBack(
        target,
        await transcriptLines(target.transcriptKey),
        stop.turnText,
      );
      const text = [...(first === null ? [] : [first]), ...stop.dropped].join(
        "\n",
      );
      return { stopped: true, restoreText: text === "" ? null : text };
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

/**
 * Press Escape in the pane when it works, wait for the turn end and clear the box Claude refilled.
 *
 * @remarks The TUI puts the stopped message back in its own input box. The box is cleared only when
 * its text is the text given back, one `C-u` for each line, so a draft the person typed stays.
 */
function interruptPane(card: Card, session: Session): Promise<InterruptResult> {
  const tmux = session.tmuxSession;
  if (!tmux) return Promise.resolve(NOTHING);
  const pane = `=${tmux}:`;
  const target = {
    ownerId: card.id,
    sessionId: session.id,
    transcriptKey: card.id,
  };
  return once(card.id, () =>
    withCardBusy(card.id, async () => {
      if ((await liveTurnState(card.id, session.id, tmux)) !== "busy")
        return NOTHING;
      assertKeysAllowed(card, session, true);
      if (questionOpen(session.id)) dropQuestions(session.id);
      await sendKeys(pane, ["Escape"]);
      const ended = await waitFor(
        async () =>
          transcriptTurnEnded(await transcriptLines(card.id)) ||
          paneTurnState(await capturePane(pane).catch(() => "")) !== "busy",
        interruptTiming.waitMs,
        interruptTiming.pollMs,
      );
      if (!ended) return { stopped: true, restoreText: null };
      await recordTurnStopped(card.id, session.id);
      const text = givenBack(
        target,
        await transcriptLines(card.id),
        lastChatSend(card.id),
      );
      if (text !== null) {
        clearChatSend(card.id);
        const box = inputBoxText(await capturePane(pane).catch(() => ""));
        if (squash(box) === squash(text)) {
          for (let n = text.split("\n").length; n > 0; n--)
            await sendKeys(pane, ["C-u"]);
        }
      }
      return { stopped: true, restoreText: text };
    }),
  );
}
