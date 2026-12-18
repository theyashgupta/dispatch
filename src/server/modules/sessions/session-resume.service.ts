import {
  isParked,
  PARK_REFUSALS,
  RESUMING_TEXT,
  type ParkRefusal,
} from "../../../shared/session-park.js";
import type { Card } from "../../../shared/types.js";
import { actionableCard } from "../../services/orchestration/card-target.js";
import { resumeSession } from "../../services/orchestration/resume-session.js";
import { runClaude } from "../../services/orchestration/run-claude.js";
import {
  RESUME_MISSING,
  StartStepError,
} from "../../services/orchestration/steps.js";
import { record } from "../../services/orchestration/supervisor-record.js";
import { ConflictError } from "../../shared/errors/index.js";
import {
  findCard,
  isStarting,
  setSessionState,
  setStatusReason,
} from "./data/index.js";

export const resumeTools = { runClaude, resumeSession };
const running = new Map<string, Promise<void>>();

function refuse(reason: ParkRefusal): never {
  throw new ConflictError("resume-refused", {
    reason,
    text: PARK_REFUSALS[reason],
  });
}

async function resume(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session || !isParked(session)) refuse("not-parked");
  if (!session.claudeSessionId) refuse("no-conversation");
  if (session.runtime === "stream") refuse("not-terminal");
  if (card.paused) refuse("paused");
  if (isStarting(cardId)) refuse("starting");
  await setStatusReason(cardId, RESUMING_TEXT);
  try {
    if (findCard(cardId)?.activeSessionId !== session.id) refuse("busy");
    const outcome = await resumeTools.runClaude(cardId, { wait: true });
    if (outcome === "no-session") {
      if (findCard(cardId)?.activeSessionId !== session.id) refuse("busy");
      await resumeTools.resumeSession(cardId, "parked");
    } else if (outcome !== "launched") {
      refuse(
        outcome === "account" || outcome === "workspace-missing"
          ? "resume-failed"
          : outcome,
      );
    }
    const live = findCard(cardId);
    if (
      live?.activeSessionId !== session.id ||
      live.sessionLost ||
      !(await setSessionState(cardId, session.id, "idle"))
    )
      refuse("resume-failed");
    record(card, session, { action: "resume_parked", result: "idle" });
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    if (
      error instanceof StartStepError &&
      error.variant === "repl-timeout" &&
      !RESUME_MISSING.test(error.stderr)
    )
      refuse("resume-not-ready");
    refuse("resume-failed");
  } finally {
    await setStatusReason(
      cardId,
      null,
      findCard(cardId)?.statusReason === "Resumed, reattached"
        ? "Resumed, reattached"
        : RESUMING_TEXT,
    );
  }
}

/** A send and an explicit resume must observe the same readiness result. */
export function resumeParkedSession(id: string): Promise<void> {
  const cardId = findCard(id)?.id ?? id;
  const pending = running.get(cardId);
  if (pending) return pending;
  const launch = resume(cardId).finally(() => running.delete(cardId));
  running.set(cardId, launch);
  return launch;
}

/** Join before waiting for account moves, whose lock can time out before readiness. */
export function resumeBeforeInput(card: Card): Promise<void> | undefined {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  return (
    running.get(card.id) ??
    (session && isParked(session) ? resumeParkedSession(card.id) : undefined)
  );
}
