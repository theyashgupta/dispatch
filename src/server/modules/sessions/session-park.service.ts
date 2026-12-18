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

function refuse(reason: ParkRefusal): never {
  throw new ConflictError("park-refused", {
    reason,
    text: PARK_REFUSALS[reason],
  });
}

function active(card: Card) {
  if (card.column === "in_progress") refuse("in-progress");
  if (isStarting(card.id)) refuse("starting");
  if (card.paused) refuse("paused");
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session) refuse("no-live-session");
  if (session.runtime === "stream") refuse("not-terminal");
  if (isParked(session)) refuse("already-parked");
  if (
    !session.tmuxSession ||
    card.sessionLost ||
    session.state === "stopped" ||
    session.state === "lost"
  )
    refuse("no-live-session");
  if (!session.claudeSessionId) refuse("no-conversation");
  return { session, name: session.tmuxSession };
}

function checkIdle(id: string, session: Session, pane: string) {
  if (exitHeldForMove(id, session.id, pane)) refuse("account-move");
  const hook = hookViewOf({ cardId: id, sessionId: session.id });
  const activity = readParkActivity(pane);
  if (questionOpen(session.id)) refuse("question-open");
  if (
    permissionHeld(session.id) ||
    permissionWaitOf(id, session.id) ||
    activity.permission ||
    session.state === "permission_prompt"
  )
    refuse("permission-open");
  if (activity.dialog) refuse("question-open");
  if (
    hook.pending ||
    session.pendingWork ||
    activity.background ||
    activity.exitMenu
  )
    refuse("background-task");
  if (activity.tool) refuse("tool-running");
  if (
    hook.turn === "prompted" ||
    hook.turn === "running" ||
    turnStateOf(id, session.id, pane) !== "idle" ||
    activity.busy ||
    session.state === "working"
  )
    refuse("turn-running");
  if (activity.draft) refuse("draft");
  if (!activity.ready) refuse("busy");
}

/** A child can be reparented when the agent exits. Save its pid while ancestry is still visible. */
async function snapshot(name: string) {
  const roots = (await parkTools.panePidsBySession())?.get(name);
  if (roots && roots.length > 1) refuse("split-terminal");
  if (!roots?.length) refuse("busy");
  const table = await parkTools.readProcessSnapshot();
  if (!table) refuse("busy");
  const shell = roots[0];
  const job = table.foreground.get(shell);
  if (!job || !table.children.get(shell)?.includes(job))
    refuse("no-live-session");
  const pids = treeOf(table.children, [job]);
  return { pids, starts: table.starts };
}

type Job = Awaited<ReturnType<typeof snapshot>>;

async function endSurvivors({ pids, starts }: Job): Promise<boolean> {
  const sameProcesses = async (candidates: number[]) => {
    const current = await parkTools.readProcessSnapshot();
    if (!current) refuse("exit-failed");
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
    refuse("no-live-session");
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
      refuse("busy");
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
      refuse("exit-failed");
    }
  }
  const ended = await endSurvivors(job).catch(() => false);
  record(card, session, {
    action: "park",
    result: ended ? "released" : "exit-failed",
  });
  if (!ended) refuse("exit-failed");
}

/** Serialize terminal input and lifecycle actions so a park cannot interrupt a new turn. */
export async function parkSession(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  if (isResuming(card.id)) refuse("resuming");
  const result = await withCardLock(card.id, () =>
    withCardBusy(card.id, async () => {
      const { session, name } = active(card);
      const target = `=${name}:`;
      if (
        !(await parkTools
          .sessionEnvHas(`=${name}`, SHELL_SESSION_ENV)
          .catch(() => false))
      )
        refuse("legacy");
      if (await parkTools.paneAtPrompt(target)) refuse("no-live-session");
      const job = await snapshot(name);
      const pane = await parkTools.capturePane(target).catch(() => "");
      const fresh = active(actionableCard(card.id));
      if (fresh.session.id !== session.id || fresh.name !== name)
        refuse("busy");
      checkIdle(card.id, fresh.session, pane);
      await rememberTerminalModel(card.id, fresh.session, pane);
      await withSessionExit(session.id, () =>
        exitSession(card, fresh.session, name, job),
      );
    }).catch((error) => {
      if (error instanceof ConflictError && error.code === "session-busy")
        refuse("busy");
      throw error;
    }),
  );
  if (result === "busy") {
    if (isStarting(card.id)) refuse("starting");
    if (card.paused) refuse("paused");
    refuse("busy");
  }
}
