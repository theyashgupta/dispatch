import fsp from "node:fs/promises";
import path from "node:path";
import type { Card, Session } from "../../../shared/types.js";
import {
  capturePane,
  hasSession,
  sendKeys,
  sendLiteral,
} from "../../shared/tmux/index.js";
import { sleep } from "../../shared/exec/index.js";
import { readTranscriptTail } from "../../shared/claude/index.js";
import { permissionHeld, questionOpen } from "../../modules/questions/index.js";
import {
  inputBoxText,
  paneReady,
  permissionDialog,
} from "../domain/supervisor-state.js";
import { record, rootOf } from "./supervisor-record.js";
import { clearTurnStopped } from "./session-turn.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";

export type SendResult = "confirmed" | "unconfirmed";

export type SendReason =
  | "permission dialog"
  | "capture failed"
  | "no tmux session"
  | "not ready"
  | "question open"
  | "no session root"
  | "dialog opened"
  | "held in prompt box"
  | "not in transcript";

export type SendOutcome = { result: SendResult; reason?: SendReason };

export interface SendTiming {
  readyMs: number;
  settleMs: number;
  confirmMs: number;
  pollMs: number;
}

export const SEND_TIMING: SendTiming = {
  readyMs: 60_000,
  settleMs: 1_500,
  confirmMs: 10_000,
  pollMs: 500,
};
const POINTER_OVER = 500;
const MATCH_CHARS = 80;
const ECHO_CHARS = 40;
const CONTROL = /\p{Cc}+/gu;

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const compact = (text: string) => text.replace(/\s+/g, "");

/** A missing pane cannot prove that typing is safe. */
export async function captureForInput(
  target: string,
): Promise<
  { pane: string } | { reason: "permission dialog" | "capture failed" }
> {
  const pane = await capturePane(target).catch(() => null);
  if (!pane?.trim()) return { reason: "capture failed" };
  return permissionDialog(pane) ? { reason: "permission dialog" } : { pane };
}

/** The line `sendConfirmed` types for a text: control characters become a space, then trimmed. */
export function typedLine(text: string): string {
  return text.replace(CONTROL, " ").trim();
}

/** Poll a check until it holds or the time is up; resolves whether it held. */
export async function waitFor(
  check: () => Promise<boolean>,
  ms: number,
  pollMs: number,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(pollMs);
  }
}

async function pointerLine(
  root: string,
  text: string,
  kind: string,
): Promise<string> {
  const dir = path.join(root, ".dispatch-input");
  await fsp.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}-${kind}.md`);
  await fsp.writeFile(file, text);
  return `Read ${file} and follow it.`;
}

/**
 * Type one line into a running Claude session and confirm it in the transcript.
 *
 * @remarks Waits for the input box, sends `C-u`, the literal line and a separate `Enter`, then
 * counts user entries that hold the first 80 normalized characters (a pointer line to a file for
 * text over 500 characters matches whole); one more `Enter` is the only retry, and each `Enter`
 * waits for a fresh ready capture so a dialog that opened meanwhile never takes it. A count from
 * another file than the before count, as after `/clear`, is compared with zero. A line that stays
 * in the input box is not confirmed, even when the transcript shows it. A held question looks like
 * a ready pane, so it is asked for before the line and before each `Enter`.
 */
export async function sendConfirmed(
  card: Card,
  session: Session,
  text: string,
  kind: string,
  timing: SendTiming = SEND_TIMING,
  transcriptOf: () => Promise<string | null> = () =>
    sessionTranscriptPath(card, session),
): Promise<SendResult> {
  return (await sendLine(card, session, text, kind, timing, transcriptOf))
    .result;
}

/** Type one line like `sendConfirmed` and also return the reason of an unconfirmed result. */
export async function sendLine(
  card: Card,
  session: Session,
  text: string,
  kind: string,
  timing: SendTiming = SEND_TIMING,
  transcriptOf: () => Promise<string | null> = () =>
    sessionTranscriptPath(card, session),
): Promise<SendOutcome> {
  const name = session.tmuxSession;
  const target = `=${name}:`;
  const requestOpen = () =>
    questionOpen(session.id) || permissionHeld(session.id);
  const report = (
    reason: SendReason,
    line: string,
  ): { result: SendResult; reason: SendReason } => {
    record(card, session, {
      action: "send",
      kind,
      result: "unconfirmed",
      reason,
      evidence: line.slice(0, MATCH_CHARS),
    });
    return { result: "unconfirmed", reason };
  };
  if (name === undefined || !(await hasSession(`=${name}`)))
    return report("no tmux session", text);
  if (requestOpen()) return report("question open", text);

  const beforeKey = async (): Promise<SendReason | undefined> => {
    const capture = await captureForInput(target);
    if ("reason" in capture) return capture.reason;
    if (requestOpen()) return "question open";
    return paneReady(capture.pane) ? undefined : "not ready";
  };
  let refusal: SendReason | undefined;
  await waitFor(
    async () => {
      refusal = await beforeKey();
      return refusal !== "not ready";
    },
    timing.readyMs,
    timing.pollMs,
  );
  if (refusal) return report(refusal, text);

  const pointer = text.length > POINTER_OVER;
  const root = rootOf(card, session);
  if (pointer && root === "") return report("no session root", text);
  const line = typedLine(pointer ? await pointerLine(root, text, kind) : text);
  const needle = pointer
    ? normalize(line)
    : normalize(line).slice(0, MATCH_CHARS);
  const head = compact(line).slice(0, ECHO_CHARS);
  const held = async () => {
    const capture = await capturePane(target).catch(() => "");
    return (
      paneReady(capture) &&
      head !== "" &&
      compact(inputBoxText(capture)).includes(head)
    );
  };
  const matches = async () => {
    const file = await transcriptOf();
    const tail = file === null ? null : await readTranscriptTail(file);
    const count =
      tail?.userTexts.filter((t) => normalize(t).includes(needle)).length ?? 0;
    return { file, count };
  };
  const before = await matches();
  const enterIfReady = async () => {
    if (await beforeKey()) return false;
    await sendKeys(target, ["Enter"]);
    return true;
  };
  const beforeClear = await beforeKey();
  if (beforeClear) return report(beforeClear, line);
  clearTurnStopped(card.id, session.id);
  await sendKeys(target, ["C-u"]);
  const beforeText = await beforeKey();
  if (beforeText) return report(beforeText, line);
  await sendLiteral(target, line);
  await sleep(timing.settleMs);
  if (!(await enterIfReady())) return report("dialog opened", line);

  const seen = async () => {
    const now = await matches();
    return (
      now.count > (now.file === before.file ? before.count : 0) &&
      !(await held())
    );
  };
  if (await waitFor(seen, timing.confirmMs, timing.pollMs))
    return { result: "confirmed" };
  if (!(await enterIfReady())) return report("dialog opened", line);
  if (await waitFor(seen, timing.confirmMs, timing.pollMs))
    return { result: "confirmed" };
  return report(
    (await held()) ? "held in prompt box" : "not in transcript",
    line,
  );
}
