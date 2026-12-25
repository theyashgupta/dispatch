import { agentSessionId } from "../../../shared/active-session.js";
import {
  PARK_REFUSALS,
  isParked,
  type ParkRefusal,
} from "../../../shared/session-park.js";
import type { Card, Session } from "../../../shared/types.js";
import { terminatePids } from "../../adapters/worktree-processes.js";
import { withCardLock } from "../../services/orchestration/card-lock.js";
import { actionableCard } from "../../services/orchestration/card-target.js";
import {
  exitHeldForMove,
  withSessionExit,
} from "../../services/orchestration/floor-release.js";
import { withCardBusy } from "../../services/orchestration/session-input.js";
import { rememberTerminalModel } from "../../services/orchestration/session-model.js";
import { turnStateOf } from "../../services/orchestration/session-turn.js";
import {
  awaitShellPrompt,
  SHELL_SESSION_ENV,
} from "../../services/orchestration/steps.js";
import { record } from "../../services/orchestration/supervisor-record.js";
import { ConflictError } from "../../shared/errors/index.js";
import {
  readElapsed,
  readProcessSnapshot,
  sleep,
  treeOf,
} from "../../shared/exec/index.js";
import {
  capturePane,
  paneAtPrompt,
  panePidsBySession,
  sendKeys,
  sendLiteral,
  sessionEnvHas,
} from "../../shared/tmux/index.js";
import {
  hookViewOf,
  permissionWaitOf,
  sessionActive,
} from "../card-status/index.js";
import { readParkActivity } from "../providers/index.js";
import { permissionHeld, questionOpen } from "../questions/index.js";
import { isResuming } from "./session-resume.service.js";
import { findCard, isStarting, setSessionState } from "./data/index.js";

export const parkTools = {
  capturePane,
  paneAtPrompt,
  panePidsBySession,
  sendKeys,
  sendLiteral,
  sessionEnvHas,
  awaitShellPrompt,
  readProcessSnapshot,
  terminatePids,
  readElapsed,
};

function refuse(
  cardId: string,
  reason: ParkRefusal,
  condition?: "hook-turn" | "turn-state" | "pane-busy" | "session-working",
  detail?: string,
): never {
  console.warn(`[park] ${cardId} ${reason}${condition ? " " + condition : ""}`);
  throw new ConflictError("park-refused", {
    reason,
    text: PARK_REFUSALS[reason],
    ...(detail && { detail }),
  });
}

function active(card: Card) {
  if (card.column === "in_progress") refuse(card.id, "in-progress");
  if (isStarting(card.id)) refuse(card.id, "starting");
  if (card.paused) refuse(card.id, "paused");
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session) refuse(card.id, "no-live-session");
  if (session.runtime === "stream") refuse(card.id, "not-terminal");
  if (isParked(session)) refuse(card.id, "already-parked");
  if (
    !session.tmuxSession ||
    card.sessionLost ||
    session.state === "stopped" ||
    session.state === "lost"
  )
    refuse(card.id, "no-live-session");
  if (!agentSessionId(session)) refuse(card.id, "no-conversation");
  return { session, name: session.tmuxSession };
}

function checkIdle(id: string, session: Session, pane: string) {
  if (exitHeldForMove(id, session.id, pane)) refuse(id, "account-move");
  const hook = hookViewOf({ cardId: id, sessionId: session.id });
  const activity = readParkActivity(pane);
  if (questionOpen(session.id)) refuse(id, "question-open");
  if (
    permissionHeld(session.id) ||
    permissionWaitOf(id, session.id) ||
    activity.permission ||
    session.state === "permission_prompt"
  )
    refuse(id, "permission-open");
  if (activity.dialog) refuse(id, "question-open");
  if (
    hook.pending ||
    session.pendingWork ||
    activity.background ||
    activity.exitMenu
  ) {
    if (session.pendingWork) {
      const { agents = 0, wakes, description } = session.pendingWork;
      const kind = agents > 0 || wakes > 0 ? `agents=${agents}` : "shell";
      refuse(
        id,
        "background-task",
        undefined,
        `pendingWork ${kind} wakes=${wakes} ${description}`,
      );
    }
    const detail = hook.pending
      ? "hookPending"
      : activity.background
        ? "background"
        : "exitMenu";
    refuse(id, "background-task", undefined, detail);
  }
  if (activity.tool) refuse(id, "tool-running");
  if (hook.turn === "prompted" || hook.turn === "running")
    refuse(id, "turn-running", "hook-turn");
  if (turnStateOf(id, session.id, pane) !== "idle")
    refuse(id, "turn-running", "turn-state");
  if (activity.busy) refuse(id, "turn-running", "pane-busy");
  if (session.state === "working")
    refuse(id, "turn-running", "session-working");
  if (activity.draft) refuse(id, "draft");
  if (!activity.ready) refuse(id, "busy");
}

/** A child can be reparented when the agent exits. Save its pid while ancestry is still visible. */
async function snapshot(cardId: string, name: string) {
  const roots = (await parkTools.panePidsBySession())?.get(name);
  if (roots && roots.length > 1) refuse(cardId, "split-terminal");
  if (!roots?.length) refuse(cardId, "busy");
  const table = await parkTools.readProcessSnapshot();
  if (!table) refuse(cardId, "busy");
  const shell = roots[0];
  const job = table.foreground.get(shell);
  if (!job || !table.children.get(shell)?.includes(job))
    refuse(cardId, "no-live-session");
  const pids = treeOf(table.children, [job]);
  return { pids, starts: table.starts };
}

type Job = Awaited<ReturnType<typeof snapshot>>;

async function endSurvivors(
  cardId: string,
  { pids, starts }: Job,
): Promise<boolean> {
  const sameProcesses = async (candidates: number[]) => {
    const current = await parkTools.readProcessSnapshot();
    if (!current) refuse(cardId, "exit-failed");
    return candidates.filter(
      (pid) => starts.has(pid) && current.starts.get(pid) === starts.get(pid),
    );
  };
  const survivors = await sameProcesses(pids);
  if (!survivors.length) return true;
  await parkTools.terminatePids(survivors, undefined, sameProcesses);
  for (let i = 0; i < 10; i++) {
    const remaining = await parkTools.readElapsed(survivors);
    if (!remaining) return false;
    if (!remaining.size || !(await sameProcesses([...remaining.keys()])).length)
      return true;
    await sleep(50);
  }
  return false;
}

async function exitSession(
  card: Card,
  session: Session,
  name: string,
  job: Job,
) {
  const target = `=${name}:`;
  const previous = session.state ?? "idle";
  const reason = session.stateReason;
  sessionActive(card.id, session.id);
  if (!(await setSessionState(card.id, session.id, "released")))
    refuse(card.id, "no-live-session");
  const current = () =>
    findCard(card.id)?.sessions?.find((s) => s.id === session.id);
  try {
    const pane = await parkTools.capturePane(target);
    const live = current();
    if (
      !live ||
      live.state !== "released" ||
      live.tmuxSession !== name ||
      findCard(card.id)?.activeSessionId !== session.id
    )
      refuse(card.id, "busy");
    checkIdle(card.id, live, pane);
    await parkTools.sendLiteral(target, "/exit");
    await parkTools.sendKeys(target, ["Enter"]);
    await parkTools.awaitShellPrompt(name, 15_000);
  } catch (error) {
    if (
      error instanceof ConflictError ||
      !(await parkTools.paneAtPrompt(target).catch(() => false))
    ) {
      const left = await parkTools.capturePane(target).catch(() => "");
      if (!(error instanceof ConflictError) && readParkActivity(left).exitMenu)
        await parkTools.sendKeys(target, ["Escape"]).catch(() => undefined);
      if (current()?.state === "released")
        await setSessionState(card.id, session.id, previous, reason);
      if (error instanceof ConflictError) throw error;
      refuse(card.id, "exit-failed");
    }
  }
  const ended = await endSurvivors(card.id, job).catch(() => false);
  record(card, session, {
    action: "park",
    result: ended ? "released" : "exit-failed",
  });
  if (!ended) refuse(card.id, "exit-failed");
}

/** Serialize terminal input and lifecycle actions so a park cannot interrupt a new turn. */
export async function parkSession(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  if (isResuming(card.id)) refuse(card.id, "resuming");
  const result = await withCardLock(card.id, () =>
    withCardBusy(card.id, async () => {
      const { session, name } = active(card);
      const target = `=${name}:`;
      if (
        !(await parkTools
          .sessionEnvHas(`=${name}`, SHELL_SESSION_ENV)
          .catch(() => false))
      )
        refuse(card.id, "legacy");
      if (await parkTools.paneAtPrompt(target))
        refuse(card.id, "no-live-session");
      const job = await snapshot(card.id, name);
      const pane = await parkTools.capturePane(target).catch(() => "");
      const fresh = active(actionableCard(card.id));
      if (fresh.session.id !== session.id || fresh.name !== name)
        refuse(card.id, "busy");
      checkIdle(card.id, fresh.session, pane);
      await rememberTerminalModel(card.id, fresh.session, pane);
      await withSessionExit(session.id, () =>
        exitSession(card, fresh.session, name, job),
      );
    }).catch((error) => {
      if (error instanceof ConflictError && error.code === "session-busy")
        refuse(card.id, "busy");
      throw error;
    }),
  );
  if (result === "busy") {
    if (isStarting(card.id)) refuse(card.id, "starting");
    if (card.paused) refuse(card.id, "paused");
    refuse(card.id, "busy");
  }
}
