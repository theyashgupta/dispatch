import { parseCommand } from "../../../shared/chat-commands.js";
import { RESUMING_TEXT } from "../../../shared/session-park.js";
import { isResuming } from "./card-lock.js";
import {
  DEFAULT_PROVIDER_ID,
  getProvider,
  permissionCall,
} from "../../modules/providers/index.js";
import {
  closePermissionWait,
  dialogOpened,
  endQuestion,
  forgetCardStatus,
  forgetPermissionWait,
  isPauseMarker,
  openPermissionWait,
  permissionWaitOf,
  sessionActive,
  subagentEnded,
  toolFinished,
  turnEnded,
  turnStarted,
  type PendingEntry,
} from "../../modules/card-status/index.js";
import type { Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { CLAUDE_SESSION_ID } from "../../../shared/claude-session-id.js";
import {
  getHooksRuntime,
  PAUSE_TOOL_NAMES,
} from "../../shared/config/index.js";
import {
  dropQuestions,
  questionOpen,
  finishPermission,
} from "../../modules/questions/index.js";
import { floorExiting } from "./floor-release.js";
import { runQueuedChatMove } from "./move-to-chat.js";
import { runPendingMove } from "./session-account-apply.js";
import { closeLoopOnDone } from "./supervisor-actions.js";
import {
  forgetTurnState,
  recordSessionCleared,
  recordTurnEvent,
} from "./session-turn.js";

/**
 * Composite key for every per-session throttle/dedup map below (Phase 91, HOOK-01): a card owns
 * N sessions, and one sibling's death must never reap or reset another still-live sibling's
 * throttle window. An authenticated hook event always supplies a real `sessionId` — a hook
 * event never reaches {@link applyHookEvent} without one, since `registerHookToken` refuses to
 * register an orphan session id in the first place. The reap chokepoint may pass `undefined`
 * (a corrupt/pre-entity card `clearHookToken` could not resolve a target for) — the composite
 * key still forms, just with no live entry to ever match it.
 */
function throttleKey(cardId: string, sessionId: string | undefined): string {
  return `${cardId}:${sessionId}`;
}

/**
 * Composite-keyed ({@link throttleKey}) epoch ms of the last hook-driven activity stamp — the 2s
 * throttle state. Channel policy lives HERE, never in the store (setOutputChanged's JSDoc forbids
 * coalescing there). In-memory only: a backend restart just allows one early stamp, which is
 * harmless. Entries are reaped by reapActivityThrottle when a session's hook channel dies,
 * matching the reaping discipline of the watcher's per-session maps.
 */
const lastActivityStampMs = new Map<string, number>();

/**
 * The main session events that prove no question waits any more.
 *
 * @remarks An Escape in the terminal can end the turn while the question script still holds its
 * connection, so the connection alone does not prove that the question is open.
 */
const QUESTION_ENDING_EVENTS = new Set([
  "Stop",
  "StopFailure",
  "UserPromptSubmit",
  "SessionStart",
]);

/**
 * Minimum ms between hook-driven PostToolUse activity stamps per session. Matches the pane
 * watcher's 2000ms tick, so hook-path dot latency is never worse than the pane path's while a
 * parallel tool-call burst can no longer enqueue several board.json writes + SSE frames per
 * second. Stop is EXEMPT: it fires once per turn (inherently rate-limited) and is the turn's
 * final event, so a throttled Stop would permanently drop the stamp for the turn's actual
 * final output — no later event exists to self-heal it, unlike the leading-edge drops the
 * throttle is designed for.
 */
const ACTIVITY_THROTTLE_MS = 2000;

/**
 * Drop a session's activity-throttle entry when its hook channel dies. Wired into the store's
 * token-release chokepoint at boot (composed with the token registry unregister), so every
 * session-clearing mutation reaps the entry at the moment it clears the hook fields and the
 * map cannot grow for the process lifetime. A stale entry could never wrongly suppress a
 * future stamp — this is map-hygiene parity with the watcher's per-session maps, not a
 * correctness guard. Composite-keyed ({@link throttleKey}) so a dead sibling's release can never
 * reset a surviving sibling's own throttle window.
 */
export function reapActivityThrottle(
  cardId: string,
  sessionId: string | undefined,
): void {
  const key = throttleKey(cardId, sessionId);
  lastActivityStampMs.delete(key);
  preToolUseSeq.delete(key);
  forgetTurnState(cardId, sessionId);
  forgetCardStatus(cardId, sessionId);
  forgetPermissionWait(cardId, sessionId);
  turnClosedCalls.delete(key);
}

/**
 * Composite-keyed ({@link throttleKey}) monotonic counter used ONLY as the fallback discriminator
 * for a synthesized `PreToolUse` marker when the payload carries no usable `tool_use_id` (HOOK-03
 * follow-up): `markerKey` is entirely derived from `Marker.reason`, so a SECOND same-session pause
 * with the identical fixed reason text ("waiting on AskUserQuestion") would dedup against the
 * first pause's still-standing `lastMarker` — `flipBack` deliberately never clears it — and
 * silently never flip the card for a genuinely new, still-blocking pause. Incrementing this per
 * call gives every fallback-path pause a distinct reason/markerKey without touching
 * `board.store.ts`'s dedup guard or `flipBack`'s contract at all. Values carry no meaning beyond
 * distinctness, and distinctness must hold ACROSS channel lifetimes, not just within one: entries
 * are reaped at the token-release chokepoint alongside `lastActivityStampMs`, but a session's
 * `lastMarker` survives every session-clearing mutator, so a counter restarting at a fixed seed
 * would reproduce the dead channel's key on the new channel's first fallback pause and be
 * dedup-swallowed — hence {@link resolvePreToolUseDiscriminator} seeds a fresh entry from
 * `Date.now()`, never `0`.
 */
const preToolUseSeq = new Map<string, number>();

/**
 * The reviewed transcripts showed no model turn after these four commands.
 * A command without such evidence still starts a turn.
 */
const LOCAL_COMMANDS = new Set(["clear", "model", "effort", "rename"]);

const MAIN_EVENTS = new Set<unknown>([
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
]);

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * Resolve the per-invocation discriminator a synthesized `PreToolUse` marker's `reason` folds in
 * (HOOK-03 follow-up): the payload's own `tool_use_id` when present and well-formed — validated
 * with the same string-plus-bounded-charset shape as `session_id` below, never trusted blindly —
 * else the next value from the composite-keyed ({@link throttleKey}) {@link preToolUseSeq}
 * fallback, seeded from `Date.now()` on first miss so a fresh hook channel can never reproduce a
 * dead channel's key (see {@link preToolUseSeq}). Either path is distinct per call and across
 * channel lifetimes, which is the only property `dialogOpened` depends on; a
 * retried event carrying the SAME `tool_use_id` deliberately resolves to the SAME discriminator,
 * so the existing `lastMarker` dedup guard still suppresses a true duplicate fire.
 */
function resolvePreToolUseDiscriminator(
  key: string,
  toolUseId: unknown,
): string {
  if (typeof toolUseId === "string" && /^[\w-]{1,256}$/.test(toolUseId)) {
    return toolUseId;
  }
  const next = (preToolUseSeq.get(key) ?? Date.now()) + 1;
  preToolUseSeq.set(key, next);
  return `#${next}`;
}

/**
 * The call of each permission wait that a turn end closed, by {@link throttleKey}.
 *
 * @remarks The run of the call that a dialog waited for, after the turn already ended, is the tail
 * of that dialog and not a new turn.
 */
const turnClosedCalls = new Map<string, string>();

interface ToolCall {
  tool_name?: unknown;
  tool_input?: unknown;
  agent_id?: unknown;
}

/**
 * Open the permission wait of a session, or end one whose dialog the pane never showed.
 *
 * @remarks A chat with no terminal is skipped, because its stream reports the same request and the
 * answer. Only the run of the approved call ends a wait, since a parallel tool can finish while the
 * dialog is open. A subagent counts, because its dialog shows in the main session.
 */
async function applyPermissionEvent(
  cardId: string,
  session: Session,
  event: unknown,
  body: ToolCall | undefined,
): Promise<void> {
  if (session.runtime === "stream" && session.tmuxSession == null) return;
  if (event === "PermissionRequest") {
    if (
      typeof body?.tool_name === "string" &&
      PAUSE_TOOL_NAMES.has(body.tool_name)
    )
      return;
    await openPermissionWait(
      cardId,
      session.id,
      body?.tool_name,
      permissionCall(body),
    );
    return;
  }
  const completed =
    event === "PostToolUse" || event === "PostToolUseFailure"
      ? permissionCall(body)
      : null;
  if (completed && finishPermission(session.id, completed)) return;
  const wait = permissionWaitOf(cardId, session.id);
  if (!wait || wait.seenInPane) return;
  const ran = completed !== null && wait.call === completed;
  const turnEnded = event === "Stop" && body?.agent_id == null;
  if (turnEnded && wait.call !== null)
    turnClosedCalls.set(throttleKey(cardId, session.id), wait.call);
  if (ran || turnEnded) await closePermissionWait(cardId, session.id);
}

type HookBody = Parameters<typeof applyHookEvent>[2];

/**
 * Report the facts of one main session event to the card status module, which owns the column.
 *
 * @remarks The loop closes after the DONE word is applied, because it reads the finished card. A
 * parallel tool that ends while a question is held does not report, so the card stays in Needs input.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
async function reportToCardStatus(
  ref: { cardId: string; sessionId: string },
  key: string,
  pauseTool: string | undefined,
  claudeSessionId: string | undefined,
  body: HookBody,
): Promise<void> {
  switch (body?.hook_event_name) {
    case "UserPromptSubmit":
      return turnStarted(ref, textOf(body.prompt));
    case "PreToolUse":
      if (pauseTool === undefined) return;
      return dialogOpened(
        ref,
        pauseTool,
        resolvePreToolUseDiscriminator(key, body.tool_use_id),
      );
    case "PostToolUse":
    case "PostToolUseFailure":
      if (pauseTool === undefined && questionOpen(ref.sessionId)) return;
      return toolFinished(ref, {
        pause: pauseTool !== undefined,
        failed: body.hook_event_name === "PostToolUseFailure",
      });
    case "Stop": {
      const text = textOf(body.last_assistant_message);
      const marker = await turnEnded(ref, {
        text,
        promptId: textOf(body.prompt_id),
        claudeSessionId,
        tasks: Array.isArray(body.background_tasks)
          ? body.background_tasks
          : undefined,
        wakes: Array.isArray(body.session_crons)
          ? body.session_crons
          : undefined,
      });
      if (marker?.kind === "DONE" && text !== undefined)
        await closeLoopOnDone(ref.cardId, ref.sessionId, text);
    }
  }
}

/**
 * The single channel-policy entry point for every authenticated hook event, owning in order:
 * the pane-mode no-op guard (a straggler session injected before a config flip to `pane` must
 * mutate NOTHING — no latch, no stamp, no marker/flip; the route still authenticates), the
 * write-once hook-routed latch (`WR-05`: the SOLE site that stamps `hookRoutedAt`, and the reason
 * the latch is evidence rather than a prediction — an authenticated event is the only proof that
 * this session's hook transport actually delivers, so a version-capable session whose hook script
 * can never reach the port keeps full pane routing instead of losing every status channel; the
 * read-before-enqueue guard prevents per-event write churn, and the store's mutator refuses a
 * token-less session so the race with a queued session-clearing mutation can never latch a dead
 * session), the activity stamp on
 * PostToolUse/Stop only (the user's own typing is not agent
 * output, so UserPromptSubmit never stamps; PostToolUse is throttled, Stop is exempt — see
 * ACTIVITY_THROTTLE_MS), and the report of the turn, tool and dialog facts to the card status module.
 * `tool_name` (HOOK-03) is validated (string + exact membership in {@link PAUSE_TOOL_NAMES})
 * before use, unlike the throttle's `hook_event_name`-only binding — an untrusted payload can
 * never synthesize a marker or flip a card for a tool dispatch never registered a matcher for.
 * `tool_use_id` (also validated, see {@link resolvePreToolUseDiscriminator}) makes each PreToolUse
 * pause's synthesized marker distinct so a second same-session pause is never deduped against the
 * first's still-standing `lastMarker`. Unknown events end after the latch/stamp as no-ops.
 * @remarks `sessionId` (Phase 91) is the SOLE source of session identity, resolved by the route
 * exclusively from `resolveHookToken`: a body-claimed session id is never trusted, matching the
 * existing card-identity policy. The hook-routed latch gate reads the RESOLVED session's own
 * fields (`sessions.find(s => s.id === sessionId)`), never the card's flat mirror, so a sibling
 * that already routed can never suppress this session's own first-event evidence.
 * @remarks Every valid `session_id` is handed to `store.setClaudeSessionId`, which keeps one
 * conversation node per id on the resolved session (LOCAL-13): a `/clear` in the pane starts a new
 * conversation whose first hook event appends a node, so Resume follows the user to it. A
 * SessionStart event goes to `store.startClaudeSession`, which sets the start order that ranks the
 * nodes; every other event only touches the node.
 * @remarks A payload with an `agent_id` comes from a subagent, which cannot show a dialog, so its
 * events never reach {@link reportToCardStatus}. The one exception is `SubagentStop`, which only
 * shrinks the pending work of an ended turn and never moves the card. A held question keeps the
 * card: the main session running a tool does not end the pause while {@link questionOpen} is true.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
export async function applyHookEvent(
  cardId: string,
  sessionId: string,
  body:
    | {
        hook_event_name?: unknown;
        last_assistant_message?: unknown;
        session_id?: unknown;
        tool_name?: unknown;
        tool_input?: unknown;
        tool_use_id?: unknown;
        error?: unknown;
        transcript_path?: unknown;
        source?: unknown;
        agent_id?: unknown;
        prompt?: unknown;
        prompt_id?: unknown;
        stop_hook_active?: unknown;
        background_tasks?: PendingEntry[];
        session_crons?: PendingEntry[];
      }
    | undefined,
): Promise<void> {
  if (getHooksRuntime()?.statusChannel === "pane") return;
  const event = body?.hook_event_name;
  const fromSubagent =
    typeof body?.agent_id === "string" && body.agent_id !== "";
  if (!fromSubagent && MAIN_EVENTS.has(event)) sessionActive(cardId, sessionId);
  const local =
    event === "UserPromptSubmit" &&
    typeof body?.prompt === "string" &&
    LOCAL_COMMANDS.has(parseCommand(body.prompt)?.name ?? "");
  if (!local) recordTurnEvent(cardId, sessionId, event, body?.error);

  const session = store
    .getCard(cardId)
    ?.sessions?.find((s) => s.id === sessionId);
  if (
    !fromSubagent &&
    (event === "SessionStart" || event === "UserPromptSubmit") &&
    session?.state === "released" &&
    session.tmuxSession != null &&
    session.runtime !== "stream" &&
    !isResuming(cardId) &&
    store.getCard(cardId)?.statusReason !== RESUMING_TEXT &&
    !floorExiting(sessionId)
  ) {
    await store.setSessionStateIfSession(cardId, sessionId, "idle");
  }
  if (!fromSubagent && event === "SessionStart" && body?.source === "clear") {
    const current = store
      .getCard(cardId)
      ?.sessions?.find((s) => s.id === sessionId);
    if (
      current &&
      (current.state === "working" ||
        current.state === "idle" ||
        current.state === undefined)
    )
      await recordSessionCleared(cardId, sessionId);
  }
  if (session?.hookRoutedAt == null) {
    await store.markHookRouted(cardId, sessionId, new Date().toISOString());
  }

  const key = throttleKey(cardId, sessionId);
  const bodySessionId = textOf(body?.session_id);
  const sid =
    bodySessionId !== undefined && CLAUDE_SESSION_ID.test(bodySessionId)
      ? bodySessionId
      : undefined;
  if (sid !== undefined) {
    if (event === "SessionStart")
      await store.startClaudeSession(
        cardId,
        sessionId,
        sid,
        new Date().toISOString(),
      );
    else await store.setClaudeSessionId(cardId, sessionId, sid);
  }
  if (getProvider(DEFAULT_PROVIDER_ID).history.isPath(body?.transcript_path)) {
    await store.setTranscriptPath(cardId, sessionId, body.transcript_path);
  }

  const toolName =
    !fromSubagent &&
    typeof body?.tool_name === "string" &&
    PAUSE_TOOL_NAMES.has(body.tool_name)
      ? body.tool_name
      : undefined;

  if (event === "PostToolUse" || event === "Stop") {
    const now = Date.now();
    const last = lastActivityStampMs.get(key);
    if (
      event === "Stop" ||
      last === undefined ||
      now - last >= ACTIVITY_THROTTLE_MS
    ) {
      lastActivityStampMs.set(key, now);
      await store.setOutputChanged(cardId, new Date().toISOString());
    }
  }

  if (
    !fromSubagent &&
    typeof event === "string" &&
    QUESTION_ENDING_EVENTS.has(event)
  ) {
    dropQuestions(sessionId);
  }

  const closedCall = turnClosedCalls.get(key);
  turnClosedCalls.delete(key);
  if (session) await applyPermissionEvent(cardId, session, event, body);
  const dialogTail =
    closedCall !== undefined &&
    (event === "PostToolUse" || event === "PostToolUseFailure") &&
    closedCall === permissionCall(body);

  if (!fromSubagent && event === "UserPromptSubmit")
    await closePermissionWait(cardId, sessionId);

  const wait = permissionWaitOf(cardId, sessionId);
  const pauseEnded =
    toolName !== undefined &&
    (event === "PostToolUse" || event === "PostToolUseFailure");
  const card = store.getCard(cardId);
  const held =
    card?.column === "needs_input" &&
    isPauseMarker(card.sessions?.find((s) => s.id === sessionId)?.lastMarker);
  const mainRanOn =
    !fromSubagent &&
    event === "PostToolUse" &&
    held &&
    !questionOpen(sessionId);
  const dismissed =
    event === "Stop" && !fromSubagent && isPauseMarker(wait?.before.marker);
  if (pauseEnded || mainRanOn || dismissed)
    await endQuestion(cardId, sessionId);

  if (!fromSubagent && !dialogTail && !local)
    await reportToCardStatus({ cardId, sessionId }, key, toolName, sid, body);

  if (
    event === "SubagentStop" &&
    typeof body?.agent_id === "string" &&
    body.agent_id.length >= 1 &&
    body.agent_id.length <= 256
  )
    await subagentEnded(
      { cardId, sessionId },
      {
        agentId: body.agent_id,
        tasks: Array.isArray(body.background_tasks)
          ? body.background_tasks
          : undefined,
        wakes: Array.isArray(body.session_crons)
          ? body.session_crons
          : undefined,
      },
    );

  if (event === "Stop") {
    void runPendingMove(cardId, sessionId)
      .catch((err: unknown) => {
        console.warn(
          `[hooks] pending account move failed for card ${cardId}: ${(err as Error).message}`,
        );
      })
      .then(() => runQueuedChatMove(cardId, sessionId))
      .catch((err: unknown) => {
        console.warn(
          `[hooks] queued chat move failed for card ${cardId}: ${(err as Error).message}`,
        );
      });
  }
}
