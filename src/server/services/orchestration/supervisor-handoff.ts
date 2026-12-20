import {
  newestJsonl,
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  HANDOFF_CANCEL_LINE,
  HANDOFF_REQUEST_TITLE,
} from "../../../shared/dispatch-lines.js";
import type { BoardPolicy, Card, Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { sleep } from "../../shared/exec/index.js";
import { capturePane, sendKeys, sendLiteral } from "../../shared/tmux/index.js";
import {
  ENGINE_FILE,
  loopFilePath,
  parseEngineFile,
} from "../domain/loop-progress.js";
import { isPrdModel, resumeFilePath } from "../domain/prd-progress.js";
import { permissionHeld, questionOpen } from "../../modules/questions/index.js";
import { paneBusy, paneReady } from "../../modules/providers/index.js";
import { readLoopFile } from "./loop-progress-reader.js";
import {
  giveUp,
  record,
  rootOf,
  sessionOf,
  terminalMoveActive,
} from "./supervisor-record.js";
import {
  sendConfirmed,
  SEND_TIMING,
  waitFor,
  type SendResult,
} from "./supervisor-send.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";

export interface HandoffTiming {
  readyMs: number;
  engineMs: number;
  cancelWindowMs: number;
  clearMs: number;
  pollMs: number;
}

const HANDOFF_TIMING: HandoffTiming = {
  readyMs: 60_000,
  engineMs: 80_000,
  cancelWindowMs: 5 * 60_000,
  clearMs: 10_000,
  pollMs: 500,
};
const CLEAR_ENTRY = "<command-name>/clear</command-name>";
const REQUEST_SIGN = new RegExp(
  `${HANDOFF_REQUEST_TITLE}|context-refresh request|-handoff(-hard)?\\.md`,
);

interface Resumed {
  at: number;
  transcript: string;
}

const crossings = new Map<string, boolean>();
const resumed = new Map<string, Resumed>();

/** The handoff request a loop receives at the context threshold, restating the orchestrator's request file. */
export function handoffRequestText(
  slug: string,
  root: string,
  hard: boolean,
  prdFile?: string,
  single = prdFile !== undefined,
): string {
  const engine = path.join(root, ENGINE_FILE);
  const resume = path.join(root, resumeFilePath(slug, prdFile, single));
  const steps = [
    `Invoke the session-handoff skill. Write its resume prompt to ${resume}. The prompt must tell the next session to write its own session id into the session_id line of ${engine} before any phase work.`,
  ];
  if (!single) {
    steps.push(
      `Update ${path.join(root, loopFilePath(slug, "progress.md"))} with the exact current unit and phase.`,
    );
  }
  steps.push(
    `As the very last action, set the session_id line in ${engine} to handoff-pending.`,
    `Print the line HANDOFF_READY ${slug} and end your turn without starting new work.`,
  );
  return [
    hard
      ? `${HANDOFF_REQUEST_TITLE} (hard limit). Your context is at the hard limit. Hand off now: do not start or wait for more work. Record where you are, then:`
      : `${HANDOFF_REQUEST_TITLE}. Your context is high. Do not interrupt in-flight work. Let running background agents and shells finish and record the current phase gate first. Then, at that safe point:`,
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    "The resume prompt must restate the marker rule (end a stop for a human with its own line DISPATCH_STATUS: NEEDS_INPUT - <reason>, and the finished loop with DISPATCH_STATUS: DONE - <summary>) and the handoff rule (hand off only when asked, or when the status line passes 80 percent).",
  ].join("\n");
}

/** The first prompt of the fresh session after a handoff. */
export function resumePromptText(
  slug: string,
  root: string,
  prdFile?: string,
  single = prdFile !== undefined,
): string {
  const engine = path.join(root, ENGINE_FILE);
  return [
    `Resume the ${slug} loop. First write your own session id (the basename of your newest transcript file) into the session_id line of ${engine}.`,
    `Then read ${path.join(root, resumeFilePath(slug, prdFile, single))} and follow it.`,
    "When you stop to wait for a human, end that message with its own line DISPATCH_STATUS: NEEDS_INPUT - <reason>; when the loop is finished, end with DISPATCH_STATUS: DONE - <summary>.",
    "Hand off context only when asked, or when the status line passes 80 percent; never on your own estimate.",
  ].join(" ");
}

/** The loop name the handoff request carries and whether the loop engine is active and already pending. */
function handoffFacts(
  card: Card,
): { name: string; active: boolean; pending: boolean } | null {
  const progress = card.loopProgress;
  const engine = progress?.engine;
  return progress && engine
    ? {
        name: progress.slug,
        active: engine.active && !engine.closed,
        pending: engine.handoffPending,
      }
    : null;
}

/** Whether the loop engine already says the handoff is pending. */
export function isHandoffPending(card: Card): boolean {
  return handoffFacts(card)?.pending === true;
}

/** Whether the pane shows the input prompt and no running turn. */
async function quietAndReady(target: string): Promise<boolean> {
  const pane = await capturePane(target).catch(() => "");
  return paneReady(pane) && !paneBusy(pane);
}

/**
 * Send the handoff request once per threshold crossing, and the hard request once above the hard threshold.
 *
 * @remarks
 * The crossing re-arms when the meter falls under `handoffPercent`, as after a clear. A
 * session that is already `handoff-pending` gets no request.
 */
export async function checkHandoffThreshold(
  card: Card,
  session: Session,
  policy: Pick<BoardPolicy, "handoffPercent" | "handoffHardPercent">,
): Promise<void> {
  const facts = handoffFacts(card);
  if (!facts?.active) return;
  const percent = session.contextPercent;
  if (percent == null) return;
  if (percent < policy.handoffPercent) {
    crossings.delete(session.id);
    return;
  }
  if (facts.pending) return;
  const hardSent = crossings.get(session.id) ?? false;
  const hard = percent >= policy.handoffHardPercent && !hardSent;
  if (crossings.has(session.id) && !hard) return;
  crossings.set(session.id, hardSent || hard);
  await sendHandoffRequest(card, session, facts.name, hard, {
    contextPercent: percent,
  });
}

/** Send the handoff request of a loop and record its `handoff_request` row. */
export async function sendHandoffRequest(
  card: Card,
  session: Session,
  slug: string,
  hard: boolean,
  data: Record<string, unknown>,
  send: typeof sendConfirmed = sendConfirmed,
): Promise<SendResult> {
  const result = await send(
    card,
    session,
    handoffRequestText(
      slug,
      rootOf(card, session),
      hard,
      card.loopProgress?.prdFile,
      isPrdModel(card.loopProgress),
    ),
    hard ? "handoff-hard" : "handoff",
  );
  record(card, session, { action: "handoff_request", hard, ...data, result });
  return result;
}

/**
 * Send one cancel line when the fresh session receives a handoff request within five minutes of the resume.
 */
export async function checkHandoffCancel(
  card: Card,
  session: Session,
  now: number,
  timing: HandoffTiming = HANDOFF_TIMING,
): Promise<void> {
  const after = resumed.get(session.id);
  if (!after) return;
  if (now - after.at > timing.cancelWindowMs) {
    resumed.delete(session.id);
    return;
  }
  const tail = await getProvider(DEFAULT_PROVIDER_ID).history.readTail(
    after.transcript,
  );
  if (!tail?.userTexts.some((text) => REQUEST_SIGN.test(text))) return;
  resumed.delete(session.id);
  const result = await sendConfirmed(
    card,
    session,
    HANDOFF_CANCEL_LINE,
    "handoff-cancel",
    SEND_TIMING,
    () => Promise.resolve(after.transcript),
  );
  record(card, session, { action: "handoff_cancel", result });
}

async function engineSessionId(root: string): Promise<string | null> {
  const text = await readLoopFile(root, ENGINE_FILE);
  return text === null
    ? null
    : (parseEngineFile(text, false).engine?.sessionId ?? null);
}

/**
 * Start a fresh conversation in the same pane and resume the loop in it.
 *
 * @remarks
 * The clear is confirmed by a new transcript file in the project folder that holds the `/clear`
 * command entry, and an unconfirmed `/clear` is typed once more. Enter goes out only on a ready
 * pane or the command menu with `/clear` selected. The resume prompt is confirmed in that file, the
 * engine must name it within 80 s, and any unconfirmed step leaves the session at `needs_input`.
 */
export async function runFreshSession(
  card: Card,
  session: Session,
  timing: HandoffTiming = HANDOFF_TIMING,
): Promise<boolean> {
  const slug = card.loopProgress?.slug;
  const root = rootOf(card, session);
  const target = `=${session.tmuxSession}:`;
  const old = await sessionTranscriptPath(card, session);
  const fail = async (step: string): Promise<false> => {
    await giveUp(
      card,
      session,
      { action: "handoff", result: "unconfirmed", step },
      `handoff: ${step} not confirmed`,
    );
    return false;
  };
  if (!slug || old === null) return fail("transcript");
  const dir = path.dirname(old);
  const newest = () => newestJsonl(dir);
  const requestOpen = () =>
    questionOpen(session.id) ||
    permissionHeld(session.id) ||
    terminalMoveActive(sessionOf(card.id, session.id));
  const quiet = async () => (await quietAndReady(target)) && !requestOpen();

  const known = new Set(await fsp.readdir(dir).catch(() => [] as string[]));
  const cleared = async () => {
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith(".jsonl") || known.has(name)) continue;
      const tail = await getProvider(DEFAULT_PROVIDER_ID).history.readTail(
        path.join(dir, name),
      );
      if (tail?.userTexts.some((t) => t.startsWith(CLEAR_ENTRY))) return true;
    }
    return false;
  };
  const enterable = async () => {
    const pane = await capturePane(target).catch(() => "");
    return !paneBusy(pane) && !requestOpen() && paneReady(pane, "/clear");
  };

  if (!(await waitFor(quiet, timing.readyMs, timing.pollMs)))
    return fail("clear");
  for (let attempt = 0; attempt < 2 && !(await cleared()); attempt++) {
    if (
      attempt > 0 &&
      !(await waitFor(enterable, timing.readyMs, timing.pollMs))
    )
      return fail("clear");
    await sendKeys(target, ["C-u"]);
    if (!(await waitFor(quiet, timing.readyMs, timing.pollMs)))
      return fail("clear");
    await sendLiteral(target, "/clear");
    await sleep(SEND_TIMING.settleMs);
    if (!(await enterable())) return fail("clear");
    await sendKeys(target, ["Enter"]);
    await waitFor(cleared, timing.clearMs, timing.pollMs);
  }
  if (!(await cleared())) return fail("clear");
  if (!(await waitFor(quiet, timing.readyMs, timing.pollMs)))
    return fail("clear");

  const sent = await sendConfirmed(
    card,
    session,
    resumePromptText(
      slug,
      root,
      card.loopProgress?.prdFile,
      isPrdModel(card.loopProgress),
    ),
    "resume",
    SEND_TIMING,
    newest,
  );
  const fresh = await newestJsonl(dir);
  if (sent !== "confirmed" || fresh === null || fresh === old)
    return fail("resume prompt");
  const id = path.basename(fresh, ".jsonl");
  const named = await waitFor(
    async () => (await engineSessionId(root)) === id,
    timing.engineMs,
    timing.pollMs,
  );
  if (!named) return fail("engine session id");
  await store.setTranscriptPath(card.id, session.id, fresh);
  resumed.set(session.id, { at: Date.now(), transcript: fresh });
  crossings.delete(session.id);
  record(card, session, {
    action: "handoff",
    result: "confirmed",
    sessionId: id,
  });
  return true;
}

/** Hand off at `handoff_ready`: wait for the turn to end, then run the fresh session steps. */
export async function runHandoff(
  card: Card,
  session: Session,
  timing: HandoffTiming = HANDOFF_TIMING,
): Promise<boolean> {
  const target = `=${session.tmuxSession}:`;
  const quiet = await waitFor(
    async () => !paneBusy(await capturePane(target).catch(() => "")),
    timing.readyMs,
    timing.pollMs,
  );
  if (!quiet) {
    await giveUp(
      card,
      session,
      { action: "handoff", result: "unconfirmed", step: "busy" },
      "handoff: still busy",
    );
    return false;
  }
  return runFreshSession(card, session, timing);
}
