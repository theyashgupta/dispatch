import type { BoardKey, Card, Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  capturePane,
  paneAtPrompt,
  sendKeys,
  sendLiteral,
  sessionEnvHas,
} from "../../shared/tmux/index.js";
import { backgroundExitMenu } from "../../modules/providers/index.js";
import { floorReleasable } from "../domain/floor-release.js";
import { withCardLock } from "./card-lock.js";
import { stopStream, streamBusy, streamStatus } from "./stream-session.js";
import { footer } from "./session-account-move.js";
import { turnStateOf } from "./session-turn.js";
import { awaitShellPrompt, READY, SHELL_SESSION_ENV } from "./steps.js";
import {
  isAccountCopyConfirmation,
  readAccountCopyChoice,
} from "../../modules/providers/index.js";
import { record, sessionOf, terminalMoveActive } from "./supervisor-record.js";

const EXIT_TIMEOUT_MS = 15_000;
const EVIDENCE = "memory floor";

const exiting = new Set<string>();

export const floorReleaseTools: {
  capturePane: typeof capturePane;
  paneAtPrompt: typeof paneAtPrompt;
  sendKeys: typeof sendKeys;
  sendLiteral: typeof sendLiteral;
  awaitShellPrompt: typeof awaitShellPrompt;
  sessionEnvHas: typeof sessionEnvHas;
  streamStatus: typeof streamStatus;
  streamBusy: typeof streamBusy;
  stopStream: typeof stopStream;
} = {
  capturePane,
  paneAtPrompt,
  sendKeys,
  sendLiteral,
  awaitShellPrompt,
  sessionEnvHas,
  streamStatus,
  streamBusy,
  stopStream,
};

/**
 * True while a release or park types `/exit` into the session.
 *
 * @remarks The pane still shows Claude until the shell prompt returns, so the supervisor holds `released` by this flag in that window.
 */
export function floorExiting(sessionId: string): boolean {
  return exiting.has(sessionId);
}

/** Keep the supervisor from mistaking the old prompt for a manual restart. */
export async function withSessionExit<T>(
  sessionId: string,
  exit: () => Promise<T>,
): Promise<T> {
  exiting.add(sessionId);
  try {
    return await exit();
  } finally {
    exiting.delete(sessionId);
  }
}

/** Enter can approve a conversation copy even when the board has not recorded the dialog. */
export function exitHeldForMove(
  cardId: string,
  sessionId: string,
  pane: string,
): boolean {
  let session: Session | undefined;
  try {
    session = sessionOf(cardId, sessionId);
  } catch {
    return true;
  }
  return (
    !session ||
    terminalMoveActive(session) ||
    readAccountCopyChoice(pane) !== null ||
    isAccountCopyConfirmation(pane)
  );
}

function liveSession(cardId: string, sessionId: string) {
  const card = store.getCard(cardId);
  const session = card?.sessions?.find((s) => s.id === sessionId);
  return card && session ? { card, session } : null;
}

/**
 * Exit Claude in one finished session and mark it `released`, or only stop a stream child, or answer false.
 *
 * @remarks The tmux session, the pane text, the column and the DONE marker stay. A legacy session has no
 * shell under Claude, so it is skipped. The state is written before `/exit` so `send_prompt` refuses in
 * the exit window, and an exit that does not reach the shell in 15 s restores it.
 */
async function releaseOne(card: Card, session: Session): Promise<boolean> {
  const tools = floorReleaseTools;
  const outcome = await withCardLock(card.id, async () => {
    const live = liveSession(card.id, session.id);
    if (
      !live ||
      !floorReleasable(live.card, live.session, store.isStarting(card.id))
    )
      return false;
    if (live.session.runtime === "stream") {
      if (
        !tools.streamStatus(card.id, session.id).alive ||
        tools.streamBusy(session.id)
      )
        return false;
      await tools.stopStream(session.id);
      return "stopped";
    }
    const tmuxSession = live.session.tmuxSession!;
    const target = `=${tmuxSession}:`;
    const shellUnder = await tools
      .sessionEnvHas(`=${tmuxSession}`, SHELL_SESSION_ENV)
      .catch(() => false);
    if (!shellUnder) return false;
    const pane = await tools.capturePane(target).catch(() => "");
    if (exitHeldForMove(card.id, session.id, pane)) {
      record(card, session, {
        action: "release_session",
        result: "busy",
        evidence: `${EVIDENCE}, account move`,
      });
      return false;
    }
    if (
      turnStateOf(card.id, session.id, pane) !== "idle" ||
      !READY.test(footer(pane))
    )
      return false;
    const previous = live.session.state ?? "idle";
    return withSessionExit(session.id, async () => {
      await store.setSessionStateIfSession(card.id, session.id, "released");
      try {
        await tools.sendLiteral(target, "/exit");
        await tools.sendKeys(target, ["Enter"]);
        await tools.awaitShellPrompt(tmuxSession, EXIT_TIMEOUT_MS);
      } catch {
        if (await tools.paneAtPrompt(target).catch(() => false)) return true;
        const left = await tools.capturePane(target).catch(() => "");
        if (backgroundExitMenu(left)) await tools.sendKeys(target, ["Escape"]);
        if (liveSession(card.id, session.id)?.session.state === "released")
          await store.setSessionStateIfSession(card.id, session.id, previous);
        record(card, session, {
          action: "release_session",
          result: "busy",
          evidence: EVIDENCE,
        });
        return false;
      }
      return true;
    });
  });
  if (outcome === false) return false;
  record(card, session, {
    action: "release_session",
    result: "released",
    evidence: EVIDENCE,
  });
  if (outcome === "stopped") return true;
  record(
    card,
    session,
    { from: session.state ?? null, to: "released", evidence: EVIDENCE },
    "supervisor_state",
  );
  return true;
}

/**
 * Exit Claude in every finished session on a board and answer how many were released.
 *
 * @remarks Only the active session of each card is a candidate. The exits run in parallel, so the
 * call takes about one 15 s exit timeout at most.
 */
export async function releaseFinished(boardKey: BoardKey): Promise<number> {
  const candidates = store.listCards(boardKey).flatMap((card) => {
    const session = card.sessions?.find((s) => s.id === card.activeSessionId);
    return session && floorReleasable(card, session, store.isStarting(card.id))
      ? [{ card, session }]
      : [];
  });
  const results = await Promise.all(
    candidates.map(({ card, session }) =>
      releaseOne(card, session).catch(() => false),
    ),
  );
  return results.filter(Boolean).length;
}
