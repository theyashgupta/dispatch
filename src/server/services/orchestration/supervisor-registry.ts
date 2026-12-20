import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import { APPLY_MARKER_EXCLUDED_SOURCES } from "../../../shared/column-transitions.js";
import { PERMISSION_MARKER_PREFIX } from "../../../shared/marker-key.js";
import type { Card, Session, SupervisorState } from "../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isLoopCard } from "../../../shared/running-group.js";
import { FROZEN_RELAUNCH_MINUTES } from "../../../shared/orchestrator-limits.js";
import { dropQuestions, questionOpen } from "../../modules/questions/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import type { PaneSample } from "../../adapters/markers/watcher.js";
import {
  paneAtPrompt,
  sessionEnvHas,
  widenNarrowWindow,
} from "../../shared/tmux/index.js";
import {
  detectState,
  initialMemory,
  permissionDialog,
  type DetectMemory,
  type Detection,
} from "../../modules/providers/index.js";
import { promiseCompletes } from "../domain/loop-completion.js";
import {
  holdsNeedsInput,
  initialPlanMemory,
  planActions,
  planFrozenRelaunch,
  type LoopFacts,
  type PlanMemory,
} from "../domain/supervisor-plan.js";
import { holdsReleased } from "../domain/session-release.js";
import { runActions, runPlanned } from "./supervisor-actions.js";
import {
  checkHandoffCancel,
  checkHandoffThreshold,
  isHandoffPending,
} from "./supervisor-handoff.js";
import { isChatMoveQueued } from "./move-to-chat.js";
import {
  clearSessionCleared,
  clearTurnStopped,
  sessionCleared,
  turnStopped,
} from "./session-turn.js";
import {
  closePermissionWait,
  forgetPermissionWait,
  isPauseMarker,
  openPermissionWait,
  permissionWaitOf,
} from "../../modules/card-status/index.js";
import {
  cardPolicy,
  isAccountChangeFailure,
  moveToNeedsInput,
  record,
} from "./supervisor-record.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";
import { releaseIfDue } from "./session-release.js";
import { refreshLoopProgress } from "./loop-progress-reader.js";
import { isResuming } from "./card-lock.js";
import { floorExiting } from "./floor-release.js";
import {
  footer,
  reconcileTerminalMove,
  terminalMoveActive,
} from "./session-account-move.js";
import { READY, SHELL_SESSION_ENV } from "./steps.js";

export interface SupervisorWatcher {
  tmuxSession: string;
  memory: DetectMemory;
  running: boolean;
  shellRoot: boolean;
  plan: PlanMemory;
  progressRead: boolean;
  closeTriedAt: number;
  relaunchedFor: string | null;
}

const CLOSE_RETRY_MS = 60_000;

const watchers = new Map<string, SupervisorWatcher>();
let lastWakeAt: number | null = null;

/** Record when the machine woke, for the sleep cut duty. */
export function noteMachineWake(at: number): void {
  lastWakeAt = at;
}

/** The watcher of one tmux session, created from the stored state on first use. */
export function ensureWatcher(
  tmuxSession: string,
  stored: SupervisorState | null = null,
): SupervisorWatcher {
  let watcher = watchers.get(tmuxSession);
  if (watcher === undefined) {
    watcher = {
      tmuxSession,
      memory: initialMemory(stored),
      running: false,
      shellRoot: false,
      plan: initialPlanMemory(),
      progressRead: false,
      closeTriedAt: 0,
      relaunchedFor: null,
    };
    watchers.set(tmuxSession, watcher);
  }
  return watcher;
}

/** The tmux names that have a watcher. */
export function watcherNames(): string[] {
  return [...watchers.keys()];
}

/** Forget the watcher of a tmux session that is gone. */
export function dropWatcher(tmuxSession: string): void {
  watchers.delete(tmuxSession);
}

/**
 * Whether the pane shell is back at its prompt, which means claude exited.
 *
 * @remarks Only a session started under a login shell can show a shell prompt; an older session
 * whose pane root is claude itself always reads as at its prompt, so it never counts.
 */
async function atShellPrompt(watcher: SupervisorWatcher): Promise<boolean> {
  const target = `=${watcher.tmuxSession}`;
  if (!watcher.shellRoot)
    watcher.shellRoot = await sessionEnvHas(target, SHELL_SESSION_ENV);
  if (!watcher.shellRoot) return false;
  return paneAtPrompt(`${target}:`).catch(() => false);
}

type Change = Pick<Detection, "state" | "evidence" | "promptKind" | "doneLine">;

/** Write one state change and its event; resolves the previous state, or undefined when refused. */
async function recordTransition(
  card: Card,
  session: Session,
  change: Change,
): Promise<SupervisorState | null | undefined> {
  const from = session.state ?? null;
  const written = await store.setSessionStateIfSession(
    card.id,
    session.id,
    change.state,
  );
  if (!written) return undefined;
  record(
    card,
    session,
    {
      from,
      to: change.state,
      evidence: change.evidence,
      ...(change.promptKind ? { promptKind: change.promptKind } : {}),
    },
    "supervisor_state",
  );
  if (change.state === "needs_input")
    await moveToNeedsInput(card, session, change.evidence);
  return from;
}

/** The loop facts the planner reads for a card, or null for a card with no loop. */
function loopOf(card: Card): LoopFacts | null {
  const progress = card.loopProgress;
  if (!isLoopCard(card) || progress === undefined) return null;
  const { currentUnit, currentPhase } = progress.summary;
  return {
    engineActive:
      progress.engine?.active === true &&
      !progress.engine.closed &&
      progress.engine.keptOpen !== true,
    handoffPending: progress.engine?.handoffPending === true,
    unitPhase: `${currentUnit ?? "none"}/${currentPhase?.number ?? "none"}`,
  };
}

/**
 * Whether Dispatch itself plans the next step of a session, so an idle turn end is not a stop.
 *
 * @remarks An active loop of a supervised board gets its continue prompt about 2 minutes after the turn
 * ends. A `stateReason` means the supervisor already stopped and waits for a person.
 */
export function dispatchWorks(cardId: string, sessionId: string): boolean {
  const card = store.getCard(cardId);
  const session = card?.sessions?.find((s) => s.id === sessionId);
  if (!card || !session) return false;
  if (
    session.pendingClaudeAccountId !== undefined ||
    isHandoffPending(card) ||
    isChatMoveQueued(cardId, sessionId)
  )
    return true;
  return (
    cardPolicy(card)?.supervisor === "on" &&
    session.stateReason === undefined &&
    loopOf(card)?.engineActive === true
  );
}

/** The second source `detectState` checks before it reports `handoff_ready`: the loop engine file. */
function engineSessionIdOf(card: Card): string | null {
  return card.loopProgress?.engine?.sessionId ?? null;
}

/** How long a session stays frozen before the relaunch; the env override is for the sandbox e2e. */
function frozenRelaunchMs(): number {
  return (
    Number(process.env.DISPATCH_FROZEN_RELAUNCH_MS) ||
    FROZEN_RELAUNCH_MINUTES * 60_000
  );
}

/**
 * Plan and run the frozen relaunch once the session has been frozen long enough.
 *
 * @remarks The clock starts at the stored `stateSince`, so a server restart does not reset it.
 */
async function relaunchIfDue(
  card: Card,
  session: Session,
  watcher: SupervisorWatcher,
  evidence: string,
  now: number,
): Promise<void> {
  const since = session.stateSince;
  if (
    since === undefined ||
    watcher.relaunchedFor === since ||
    now - Date.parse(since) < frozenRelaunchMs()
  )
    return;
  watcher.relaunchedFor = since;
  const planned = planFrozenRelaunch(loopOf(card), watcher.plan, since);
  watcher.plan = planned.memory;
  await runActions(card, session, planned.actions, evidence);
}

/** Record one change, then plan and run its actions in the same sampling turn. */
async function act(
  card: Card,
  session: Session,
  change: Change,
  plan: PlanMemory,
  now: number,
): Promise<PlanMemory> {
  const from = await recordTransition(card, session, change);
  if (from === undefined) return plan;
  const planned = planActions({
    from,
    to: change.state,
    ...(change.promptKind ? { promptKind: change.promptKind } : {}),
    doneLine: change.doneLine,
    loop: loopOf(card),
    usageLimit: cardPolicy(card)?.usageLimit ?? "wait",
    wokeAt: lastWakeAt,
    now,
    memory: plan,
  });
  return planned.actions.length > 0
    ? runPlanned(card, session, planned, plan, change.evidence)
    : planned.memory;
}

/**
 * Record a lost session and run the resume duty once.
 *
 * @remarks A lost session leaves the watcher's capture set, so the store's `session_lost` event
 * is its only signal; a session already marked lost is not resumed twice, and a `stopped` session
 * is never resumed. A partial loss (the card still has a live session, emitted when a paused
 * session dies) is not a lost card.
 */
export async function superviseLost(cardId: string): Promise<void> {
  const card = store.getCard(cardId);
  const session = card?.sessions?.find((s) => s.id === card.activeSessionId);
  if (
    !card ||
    card.sessionLost !== true ||
    !session ||
    session.state === "lost" ||
    session.state === "released" ||
    session.state === "stopped"
  )
    return;
  if (
    store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy.supervisor !==
    "on"
  )
    return;
  await act(
    card,
    session,
    { state: "lost", evidence: "tmux: session not found" },
    initialPlanMemory(),
    Date.now(),
  );
}

const DIALOG_SAMPLES = 2;
const UNSEEN_SAMPLES = 5;
const dialogSamples = new Map<string, { open: boolean; count: number }>();

/**
 * Open or end the permission wait of a session from its pane, on every board.
 *
 * @remarks This is the only source for a session that started before the permission hook existed,
 * and the only sign that the user answered, because no hook fires on an answer. A wait whose dialog
 * the pane never showed ends after more samples, because the user can answer between two of them.
 */
export async function observePermissionDialog(
  sample: PaneSample,
): Promise<void> {
  const { cardId, sessionId, tmuxSession, pane } = sample;
  const session = store
    .getCard(cardId)
    ?.sessions?.find((s) => s.id === sessionId);
  if (session?.tmuxSession !== tmuxSession || terminalMoveActive(session))
    return;
  await permissionWaitOf(cardId, sessionId)?.written;
  const open = permissionDialog(pane);
  const column = store.getCard(cardId)?.column;
  if (column === undefined) return;
  if (
    open === true &&
    column === "needs_input" &&
    isPauseMarker(session.lastMarker) &&
    !permissionWaitOf(cardId, sessionId)
  ) {
    dialogSamples.delete(tmuxSession);
    return;
  }
  const replaced =
    open === true &&
    column !== "needs_input" &&
    session.lastMarker?.startsWith(PERMISSION_MARKER_PREFIX) !== true;
  if (replaced) forgetPermissionWait(cardId, sessionId);
  if (replaced && APPLY_MARKER_EXCLUDED_SOURCES.includes(column)) return;
  const wait = permissionWaitOf(cardId, sessionId);
  if (wait && open === true) wait.seenInPane = true;
  if (open === false || (wait ? open === true : open === null)) {
    dialogSamples.delete(tmuxSession);
    return;
  }
  const asks = open === true;
  const last = dialogSamples.get(tmuxSession);
  const count = last?.open === asks ? last.count + 1 : 1;
  dialogSamples.set(tmuxSession, { open: asks, count });
  if (count < (wait && !wait.seenInPane ? UNSEEN_SAMPLES : DIALOG_SAMPLES))
    return;
  dialogSamples.delete(tmuxSession);
  if (asks) {
    await openPermissionWait(cardId, sessionId, null);
    const opened = permissionWaitOf(cardId, sessionId);
    if (opened) opened.seenInPane = true;
  } else if (wait) {
    await closePermissionWait(cardId, sessionId);
  }
}

/**
 * Detect the state of one captured pane and record a change once.
 *
 * @remarks Sessions on a board with `supervisor: off` get no watcher, no state and no event. A sample
 * that arrives while the same session is still being sampled is skipped. A group card's loop files
 * are read before its first plan. The first sample
 * of a new watcher that reads a stored `usage_limit_wait` plans once as if from no state, so a restart
 * re-arms the limit move or wait. A session that stays `frozen` past the relaunch delay gets the
 * relaunch duty once per freeze.
 */
export async function supervisePane(
  sample: PaneSample,
  now: number = Date.now(),
): Promise<void> {
  const card = store.getCard(sample.cardId);
  const session = card?.sessions?.find((s) => s.id === sample.sessionId);
  if (!card || !session || session.tmuxSession !== sample.tmuxSession) return;
  if (terminalMoveActive(session)) {
    await reconcileTerminalMove(card.id, session.id);
    return;
  }
  const board = store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY);
  if (board?.policy.supervisor !== "on") {
    watchers.delete(sample.tmuxSession);
    return;
  }
  const created = !watchers.has(sample.tmuxSession);
  const watcher = ensureWatcher(sample.tmuxSession, session.state ?? null);
  if (watcher.running) return;
  watcher.running = true;
  try {
    await widenNarrowWindow(sample.tmuxSession);
    if (isLoopCard(card) && !watcher.progressRead) {
      await refreshLoopProgress(card.id);
      watcher.progressRead = true;
    }
    const [transcript, shellPrompt] = await Promise.all([
      sessionTranscriptPath(card, session).then((f) =>
        f === null
          ? null
          : getProvider(DEFAULT_PROVIDER_ID).history.readTail(f),
      ),
      atShellPrompt(watcher),
    ]);
    if (shellPrompt) dropQuestions(session.id);
    const engine = card.loopProgress?.engine;
    const engineOpen = engine?.active === true && !engine.closed;
    const detection = detectState({
      now,
      tmuxAlive: true,
      atShellPrompt: shellPrompt,
      paused: card.paused ?? null,
      questionHeld: questionOpen(session.id),
      pane: sample.pane,
      contextPercent: session.contextPercent ?? null,
      engineSessionId: engineSessionIdOf(card),
      completion: promiseCompletes(
        card.loopProgress,
        engineOpen,
        transcript?.lastAssistantText,
      )
        ? "complete"
        : (card.loopProgress?.completion ?? null),
      engineOpen,
      slug: card.loopProgress?.slug ?? null,
      transcript,
      memory: watcher.memory,
      stopped:
        turnStopped(card.id, session.id) || sessionCleared(card.id, session.id),
    });
    if (detection.busy) {
      clearTurnStopped(card.id, session.id);
      clearSessionCleared(card.id, session.id);
    }
    watcher.memory = detection.memory;
    const claudeShown = !shellPrompt && READY.test(footer(sample.pane));
    const recoveredMove =
      detection.state === "idle" &&
      session.stateReason === "resume_failed" &&
      card.column === "needs_input" &&
      isAccountChangeFailure(card.statusReason);
    const changed =
      !recoveredMove &&
      detection.state !== (session.state ?? null) &&
      !holdsReleased(
        session.state ?? null,
        claudeShown && !floorExiting(session.id) && !isResuming(card.id),
      ) &&
      !holdsNeedsInput(
        session.state ?? null,
        session.stateReason,
        detection,
        engineOpen,
      );
    if (changed)
      watcher.plan = await act(card, session, detection, watcher.plan, now);
    if (
      changed &&
      detection.state === "roadmap_complete" &&
      detection.doneLine === true
    )
      watcher.closeTriedAt = now;
    if (
      !changed &&
      detection.state === "roadmap_complete" &&
      detection.doneLine === true &&
      engineOpen &&
      now - watcher.closeTriedAt >= CLOSE_RETRY_MS
    ) {
      watcher.closeTriedAt = now;
      await runActions(
        card,
        session,
        [{ kind: "close_loop" }],
        detection.evidence,
      );
    }
    if (!changed && session.state === "frozen" && detection.state === "frozen")
      await relaunchIfDue(card, session, watcher, detection.evidence, now);
    await releaseIfDue(card, session, detection, changed, now);
    if (
      created &&
      !changed &&
      detection.state === "usage_limit_wait" &&
      session.stateReason === undefined
    ) {
      const planned = planActions({
        from: null,
        to: detection.state,
        loop: loopOf(card),
        usageLimit: cardPolicy(card)?.usageLimit ?? "wait",
        wokeAt: lastWakeAt,
        now,
        memory: watcher.plan,
      });
      watcher.plan = planned.memory;
      if (planned.actions.length > 0)
        await runActions(card, session, planned.actions, detection.evidence);
    }
    if (
      (detection.state === "working" || detection.state === "idle") &&
      store.getCard(card.id)?.sessions?.find((s) => s.id === session.id)
        ?.stateReason === undefined
    ) {
      await checkHandoffThreshold(card, session, board.policy);
      await checkHandoffCancel(card, session, now);
    }
  } finally {
    watcher.running = false;
  }
}
