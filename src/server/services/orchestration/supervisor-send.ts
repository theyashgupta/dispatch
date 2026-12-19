import { withTurnAdmission } from "../../modules/updates/index.js";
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
import {
  parseTranscriptEntry,
  DEFAULT_PROVIDER_ID,
  getProvider,
  clearedFrom,
} from "../../modules/providers/index.js";
import { inputLineAt } from "../domain/limit-surface.js";
import { permissionHeld, questionOpen } from "../../modules/questions/index.js";
import {
  inputBoxText,
  paneBusy,
  paneReady,
  permissionDialog,
} from "../domain/supervisor-state.js";
import {
  record,
  rootOf,
  sessionOf,
  terminalMoveActive,
} from "./supervisor-record.js";
import { clearTurnStopped, turnStopped } from "./session-turn.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";

export type SendResult = "confirmed" | "unconfirmed";

export type SendReason =
  | "permission dialog"
  | "capture failed"
  | "no tmux session"
  | "not ready"
  | "draft"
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
const HEAD_BYTES = 64 * 1024;
const MATCH_CHARS = 80;
const ECHO_CHARS = 40;
const CONTROL = /\p{Cc}+/gu;

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const compact = (text: string) => text.replace(/\s+/g, "");

/** A relaunch clears the screen before drawing the prompt. Only the readiness poll can wait through blank rows. */
export async function captureForInput(
  target: string,
  phase: "poll" | "key" = "key",
): Promise<
  { pane: string } | { reason: "permission dialog" | "capture failed" }
> {
  const pane = await capturePane(target).catch(() => null);
  if (!pane || (phase === "key" && !pane.trim()))
    return { reason: "capture failed" };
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

/** A snapshot before typing excludes files from earlier clears when the session hook is late. */
async function transcriptNames(file: string): Promise<Set<string> | null> {
  const entries = await fsp
    .readdir(path.dirname(file), { withFileTypes: true })
    .catch(() => null);
  if (entries === null) return null;
  return new Set(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
      .map((entry) => entry.name),
  );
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
 * Confirm a send from new user entries in the current transcript or the tail of a new file.
 *
 * @remarks A large attachment can push the new message out of the tail before the first poll.
 * A line still in the box is unconfirmed, and each Enter needs a fresh check for dialogs.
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
  return withTurnAdmission(
    () => deliverLine(card, session, text, kind, timing, transcriptOf),
    true,
  );
}

/** Stop can refill the prompt. Only the next user send may clear that same draft. */
async function deliverLine(
  card: Card,
  session: Session,
  text: string,
  kind: string,
  timing: SendTiming,
  transcriptOf: () => Promise<string | null>,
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
  const heldForMove = () => {
    try {
      return terminalMoveActive(sessionOf(card.id, session.id));
    } catch {
      return true;
    }
  };
  if (name === undefined || !(await hasSession(`=${name}`)))
    return report("no tmux session", text);
  if (requestOpen()) return report("question open", text);

  let stoppedDraft: string | undefined;
  const beforeKey = async (
    phase: "poll" | "key" = "key",
    typed = "",
  ): Promise<SendReason | undefined> => {
    const capture = await captureForInput(target, phase);
    if ("reason" in capture) return capture.reason;
    if (requestOpen()) return "question open";
    if (heldForMove()) return "dialog opened";
    const { pane } = capture;
    if (paneReady(pane, typed)) return undefined;
    if (kind !== "user_input" || typed !== "") return "not ready";
    const lines = pane.split("\n");
    if (!lines[inputLineAt(lines)]?.startsWith("❯")) return "not ready";
    const draft = inputBoxText(pane);
    if (!draft || !paneReady(pane, draft)) return "not ready";
    if (turnStopped(card.id, session.id)) {
      if (paneBusy(pane)) return "not ready";
      if (phase === "poll") stoppedDraft ??= draft;
      if (draft === stoppedDraft) return undefined;
    }
    return "draft";
  };
  let refusal: SendReason | undefined;
  await waitFor(
    async () => {
      refusal = await beforeKey("poll");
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
      paneReady(capture, line) &&
      head !== "" &&
      compact(inputBoxText(capture)).includes(head)
    );
  };
  const matches = (text: string) => normalize(text).includes(needle);
  const tailMatches = async (path: string | null) =>
    path !== null &&
    (
      await getProvider(DEFAULT_PROVIDER_ID).history.readTail(path)
    )?.userTexts.some(matches) === true;
  const file = await transcriptOf();
  const before =
    file === null
      ? null
      : await getProvider(DEFAULT_PROVIDER_ID).history.readFrom(file, 0, 0);
  let offset = before?.size ?? 0;
  let matched = false;
  const appendedMatch = async () => {
    if (file === null || matched) return matched;
    let end = Infinity;
    while (offset < end) {
      const chunk = await getProvider(DEFAULT_PROVIDER_ID).history.readFrom(
        file,
        offset,
        HEAD_BYTES,
      );
      if (!chunk) return false;
      if (before && chunk.ino !== before.ino) return tailMatches(file);
      if (chunk.nextOffset === offset) break;
      end = Math.min(end, chunk.size);
      offset = chunk.nextOffset;
      matched = chunk.lines.some((line) => {
        const entry = parseTranscriptEntry(line);
        return entry?.type === "user" && matches(entry.text);
      });
      if (matched) break;
    }
    return matched;
  };
  const clearFile = line === "/clear" ? file : null;
  const existing = clearFile === null ? null : await transcriptNames(clearFile);
  const clearSeen = async () => {
    if (clearFile === null || existing === null) return false;
    const id = path.basename(clearFile, ".jsonl");
    for (const name of (await transcriptNames(clearFile)) ?? []) {
      if (existing.has(name)) continue;
      const next = path.join(path.dirname(clearFile), name);
      const head = await getProvider(DEFAULT_PROVIDER_ID).history.readFrom(
        next,
        0,
        HEAD_BYTES,
        HEAD_BYTES,
      );
      if (
        head?.lines.some((entry) => clearedFrom(entry) === id) &&
        (await tailMatches(next))
      )
        return true;
    }
    return false;
  };
  const enterIfReady = async () => {
    if (await beforeKey("key", line)) return false;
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
    const current = await transcriptOf();
    const same = current === file;
    const found = same ? await appendedMatch() : await tailMatches(current);
    return (found || (same && (await clearSeen()))) && !(await held());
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
