import { DEFAULT_PROVIDER_ID } from "../../shared/active-session.js";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { DISPATCH_DATA_DIR } from "./data-dir.js";
import {
  ALL_BOARDS,
  DEFAULT_BOARD_KEY,
  DEFAULT_CHECK_COMMAND,
  defaultBoardPolicy,
  identifierPrefix,
  isReservedBoardKey,
  parseBoardKey,
} from "../../shared/board-key.js";
import { isOpenItem } from "../../shared/feed-items.js";
import { parsePrKey, parsePrUrl } from "../../shared/pr-rows.js";
import {
  applyItemUpserts,
  buildPromotedCard,
  redactItem,
  wakeItem,
  withState,
} from "./items.js";
import type {
  AccountActivityEvent,
  AccountEventType,
  ActivityEvent,
  ArchiveBoardResult,
  Board,
  BoardPolicy,
  BudgetWarning,
  BoardKey,
  BoardPatch,
  BoardScope,
  BoardSnapshot,
  Card,
  CardNotice,
  CreateBoardResult,
  NewBoard,
  Column,
  ColumnChange,
  EventType,
  PrInfo,
  ProbeUnknown,
  Session,
  SessionFields,
  SessionMeters,
  SupervisorState,
  SupervisorStateReason,
  SourceIssue,
  SourceKind,
  TrackedRefresh,
  Item,
  LinearComment,
  LoopProgress,
  OrchestrationEvent,
  PushoverGap,
  SettableItemState,
  StartError,
  TerminalError,
  ArchivedGroup,
  ArchivedGroupSummary,
  SourceCursor,
  UnwindDestination,
  WorkflowState,
  SessionRuntime,
} from "../../shared/types.js";
import { DEFAULT_CLEANUP_DELAY_DAYS } from "../../shared/types.js";
import type { CardSearchResult } from "../../shared/search.js";
import {
  type BoardDb,
  type BoardMeta,
  type ChatRow,
  type HistoryWrite,
  type PushSubscriptionRow,
  STORE_SCHEMA_VERSION,
  assertSchemaOpenable,
  openBoardDb,
} from "./board-db.js";
import {
  APPLY_MARKER_EXCLUDED_SOURCES,
  FLIP_BACK_CLEARS_LAST_MARKER,
  FLIP_BACK_SOURCES,
  MARKER_CONSUMED_SOURCES,
  isManualMoveAllowed,
} from "../../shared/column-transitions.js";
import { NEEDS_INPUT_MARKER_PREFIX } from "../../shared/marker-key.js";
import { hasSessionHistory } from "../../shared/demote-eligibility.js";
import { blocksGrouping } from "../../shared/group-members.js";
import {
  isLiveAgentSession,
  sessionAlive,
} from "../../shared/stream-session.js";
import { hasAnyRunningSession } from "../../shared/running-group.js";
import { DEFAULT_ARCHIVE_RETENTION_DAYS } from "../../shared/types.js";
import { isTicketCard } from "../../shared/linear-state.js";
import { LINEAR_PUSH_FAILED_PREFIX } from "../../shared/linear-state-map.js";
import {
  hasFreshPending,
  isAdopted,
  isPastTodo,
  isStartingCard,
  reconcile,
} from "./mapping.js";
import {
  latestClaudeSession,
  startClaudeSession,
  touchClaudeSession,
} from "./claude-sessions.js";

declare module "../../shared/types.js" {
  interface Session {
    viewSession?: string;
  }
}

export const BOARD_PATH = path.join(DISPATCH_DATA_DIR, "board.json");

const MS_PER_DAY = 86_400_000;

const RESOLVE_GUARD_MS = 10 * 60_000;

/** To Do ordering. See docs/adr/inbox-promotion.md. */
export function compareTodoOrder(a: Card, b: Card): number {
  const ap = a.promotedAt != null;
  const bp = b.promotedAt != null;
  if (ap !== bp) return ap ? -1 : 1;
  if (ap && bp) return b.promotedAt!.localeCompare(a.promotedAt!);
  const pa = a.priority === 0 ? Number.POSITIVE_INFINITY : a.priority;
  const pb = b.priority === 0 ? Number.POSITIVE_INFINITY : b.priority;
  if (pa !== pb) return pa - pb;
  return b.updatedAt.localeCompare(a.updatedAt);
}

export function isAwaitingCleanup(card: Card): boolean {
  return card.tmuxSession != null || card.workspacePath != null;
}

/**
 * Done-column paging order.
 *
 * @remarks The `id` tiebreak makes a larger `doneLimit` a strict superset of a smaller one, so
 * growing the window can never skip or repeat a row.
 */
export function compareDoneOrder(a: Card, b: Card): number {
  const aw = isAwaitingCleanup(a);
  const bw = isAwaitingCleanup(b);
  if (aw !== bw) return aw ? -1 : 1;
  const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  return a.id.localeCompare(b.id);
}

/**
 * Why an archived group cannot be restored right now, or null when it can.
 * @remarks Every member must be present, ungrouped, free of session history and in the destination
 * column, and the group id must not be live. Pure so the all-or-nothing rule is unit-testable.
 * @see docs/ARCHITECTURE.md#unwind-and-archive
 */
export function restoreBlocker(
  row: ArchivedGroup,
  live: ReadonlyMap<string, Card>,
): string | null {
  if (live.has(row.id)) return `${row.identifier} is already on the board`;
  for (const m of row.members) {
    const card = live.get(m.id);
    if (!card) return `${m.identifier} no longer exists`;
    if (card.groupId != null) return `${m.identifier} is in another group`;
    if (hasSessionHistory(card)) return `${m.identifier} has session history`;
    if (card.column !== row.destination)
      return `${m.identifier} moved to ${card.column}`;
  }
  return null;
}

/**
 * Wire projection of an archived group.
 *
 * @remarks No card snapshot, no session records, no secrets.
 */
export function redactArchivedGroup(row: ArchivedGroup): ArchivedGroupSummary {
  return {
    id: row.id,
    identifier: row.identifier,
    title: row.title,
    archivedAt: row.archivedAt,
    destination: row.destination,
    members: row.members.map((m) => ({ id: m.id, identifier: m.identifier })),
    deleteBlocked: row.deleteBlocked,
  };
}

/**
 * Strip a card's secrets before it leaves the process — the SINGLE sanctioned place a card loses
 * them. Every new read path (windowed `snapshot()`, and any future one) must call this rather than
 * duplicate the strip, so the redaction boundary can never drift. Four responsibilities:
 * (1) remove the card's own secret field; (2) remove `sessions` outright — the full array is
 * server-side only and carries every session's own secret field (the active session's own
 * `ttydPort`/`activeSessionId` already ride the wire unconditionally via the card's own flat
 * mirror fields, so no separate active-session projection is needed here, Phase 102); (3) for
 * every card with at least one session, FIELD-PICK the `SessionSummary` keys per session onto
 * `wireCard.sessionSummaries`, sorted by `createdAt` ascending, never spreading the session
 * object — this is the only place a non-active session's own
 * `prs`/`prsUnknown` become observable on the wire (`ARTIFACT-01`),
 * since `Card`'s own two fields stay a mirror of the active session only. Also resolves each
 * summary's `parentOrdinal` from `s.builtFrom` against the SAME sorted-by-`createdAt` array that
 * produces `ordinal`, so both sides of the relationship are positional and renumber together; an
 * unresolvable parent (never inherited, or the parent record has since been cleaned) yields
 * ABSENCE by explicit branch, never `undefined` leaking through a bare lookup. Resolves exactly one
 * hop — `builtFrom` is never traversed transitively (decision `D-C`). Operates on the shallow
 * copy only; never mutates the source card's `sessions` array or any session object.
 * (4) replace Linear `comments` with `commentCount` and `lastCommentId`, so comment bodies never
 * ride the broadcast snapshot.
 * @see docs/ARCHITECTURE.md#linear-sync
 * @see docs/ARCHITECTURE.md#session-projection-chokepoint
 * @see docs/ARCHITECTURE.md#session-inheritance
 */
export function redactCard(card: Card): Card {
  const wireCard = { ...card };
  delete wireCard.hookToken;
  delete wireCard.sessions;
  if (card.comments !== undefined) {
    wireCard.commentCount = card.comments.length;
    wireCard.lastCommentId = card.comments.at(-1)?.id;
  }
  delete wireCard.comments;
  const activeSession = card.sessions?.find(
    (s) => s.id === card.activeSessionId,
  );
  const activeAccount = activeSession?.claudeAccountId;
  if (activeAccount !== undefined) wireCard.claudeAccountId = activeAccount;
  if (activeSession?.pendingClaudeAccountId !== undefined)
    wireCard.pendingClaudeAccountId = activeSession.pendingClaudeAccountId;
  if (activeSession?.terminalMove)
    wireCard.terminalMove = activeSession.terminalMove;
  if (activeSession?.accountPinned === true) wireCard.accountPinned = true;
  if (activeSession?.contextPercent !== undefined)
    wireCard.contextPercent = activeSession.contextPercent;
  if (activeSession?.model !== undefined) wireCard.model = activeSession.model;
  if (activeSession?.cost !== undefined) wireCard.cost = activeSession.cost;
  if (activeSession?.usage !== undefined) wireCard.usage = activeSession.usage;
  if (activeSession?.state !== undefined) wireCard.state = activeSession.state;
  if (activeSession?.stateReason !== undefined)
    wireCard.stateReason = activeSession.stateReason;
  if (activeSession?.stateSince !== undefined)
    wireCard.stateSince = activeSession.stateSince;
  if (activeSession?.transcriptPath !== undefined)
    wireCard.transcriptPath = activeSession.transcriptPath;
  if (activeSession?.runtime !== undefined)
    wireCard.sessionRuntime = activeSession.runtime;
  const hasMultipleSessions = (card.sessions?.length ?? 0) >= 2;
  wireCard.sessionCount = hasMultipleSessions
    ? card.sessions!.length
    : undefined;
  const sortedSessions =
    (card.sessions?.length ?? 0) >= 1
      ? [...card.sessions!].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        )
      : undefined;
  const displayOrdinalById = new Map<string, number>();
  sortedSessions?.forEach((s, i) => displayOrdinalById.set(s.id, i + 1));
  wireCard.sessionSummaries = sortedSessions?.map((s, i) => {
    const resolvedParentOrdinal =
      s.builtFrom != null ? displayOrdinalById.get(s.builtFrom) : undefined;
    return {
      id: s.id,
      ordinal: i + 1,
      ...(s.agentLabel !== undefined && { agentLabel: s.agentLabel }),
      lost: !sessionAlive(s),
      active: s.id === card.activeSessionId,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      branch: s.branch,
      workspaceFolder:
        s.workspace == null ? undefined : path.basename(s.workspace.folder),
      lastMarker: s.lastMarker,
      ...(s.turnStartedAt !== undefined && { turnStartedAt: s.turnStartedAt }),
      ...(s.turnEndedAt !== undefined && { turnEndedAt: s.turnEndedAt }),
      claudeAccountId: s.claudeAccountId,
      claudeAccountStale: s.claudeAccountStale,
      ...(s.terminalMove && { terminalMove: s.terminalMove }),
      cleanupBlocked: s.cleanupBlocked,
      prs: s.prs,
      prsUnknown: s.prsUnknown,
      contextPercent: s.contextPercent,
      model: s.model,
      cost: s.cost,
      usage: s.usage,
      state: s.state,
      stateReason: s.stateReason,
      stateSince: s.stateSince,
      transcriptPath: s.transcriptPath,
      ...(resolvedParentOrdinal != null
        ? { parentOrdinal: resolvedParentOrdinal }
        : {}),
    };
  });
  return wireCard;
}

/** Did a reconcile refresh change the card's synced content? See docs/adr/card-sync.md. */
function syncedFieldsChanged(prev: Card, next: Card): boolean {
  return (
    prev.title !== next.title ||
    prev.url !== next.url ||
    prev.description !== next.description ||
    prev.priority !== next.priority ||
    prev.updatedAt !== next.updatedAt ||
    (prev.goneFromLinear ?? false) !== (next.goneFromLinear ?? false) ||
    prev.project?.id !== next.project?.id
  );
}

/**
 * The six flat session fields that mirror the card's active session record, as a value the
 * downgrade-drift pass can iterate. The authoritative statement of the same six lives in
 * {@link BoardStore.setActiveSession}; this list exists so the drift comparison cannot check a
 * subset of them by omission.
 * @see docs/ARCHITECTURE.md#downgrade-safety
 */
const PROJECTED_SESSION_FIELDS = [
  "tmuxSession",
  "ttydPort",
  "hookToken",
  "claudeSessionId",
  "workspacePath",
  "workspace",
] as const;

/** Do a card's flat projection and its active session record disagree? See docs/adr/session-fields.md. */
function projectionDrifted(cardValue: unknown, sessionValue: unknown): boolean {
  return (
    JSON.stringify(cardValue ?? null) !== JSON.stringify(sessionValue ?? null)
  );
}

/** Does at least one card still need {@link migrateCardsToSessionEntity}? See docs/adr/session-fields.md. */
function needsSessionEntityMigration(cards: Card[]): boolean {
  return cards.some(
    (card) =>
      card.sessions == null &&
      (card.tmuxSession !== undefined ||
        card.ttydPort !== undefined ||
        card.hookToken !== undefined ||
        card.claudeSessionId !== undefined ||
        card.workspacePath !== undefined ||
        card.workspace !== undefined),
  );
}

/** Migrate every v2.9-shaped card. See docs/adr/session-fields.md. */
function migrateCardsToSessionEntity(cards: Card[]): number {
  let migrated = 0;
  for (const card of cards) {
    if (card.sessions != null) continue;
    const {
      tmuxSession,
      ttydPort,
      hookToken,
      claudeSessionId,
      workspacePath,
      workspace,
    } = card;
    if (
      tmuxSession === undefined &&
      ttydPort === undefined &&
      hookToken === undefined &&
      claudeSessionId === undefined &&
      workspacePath === undefined &&
      workspace === undefined
    ) {
      continue;
    }
    const now = new Date().toISOString();
    const session: Session = {
      provider: DEFAULT_PROVIDER_ID,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
      tmuxSession,
      ttydPort,
      hookToken,
      claudeSessionId,
      workspacePath,
      workspace,
    };
    card.sessions = [session];
    card.activeSessionId = session.id;
    migrated += 1;
  }
  return migrated;
}

/** Seed a `claudeSessions` node. See docs/adr/session-fields.md. */
function migrateClaudeSessionNodes(cards: Card[]): number {
  let migrated = 0;
  for (const card of cards) {
    for (const session of card.sessions ?? []) {
      const id = session.claudeSessionId;
      if (id === undefined) continue;
      if (session.claudeSessions?.some((n) => n.id === id)) continue;
      (session.claudeSessions ??= []).push({
        id,
        createdAt: session.createdAt,
        lastActiveAt: session.updatedAt,
      });
      migrated += 1;
    }
  }
  return migrated;
}

export interface ReservedSession {
  sessionId: string;
  ordinal: number;
  sessionName: string;
  parentBranch?: string;
}

export interface StartedSessionFields extends SessionFields {
  replacedPendingAccountId?: string | undefined;
}

/** Fold the legacy per-prefix meta fields into the counter map. See docs/adr/board-metadata.md. */
function seedIdentifierCounters(
  meta: Partial<BoardMeta>,
): Record<string, number> {
  const counters: Record<string, number> = {};
  for (const [prefix, n] of Object.entries(meta.identifierCounters ?? {})) {
    if (typeof n === "number" && Number.isInteger(n) && n >= 0)
      counters[prefix] = n;
  }
  const legacyLocal = meta.localTicketCounter;
  if (
    typeof legacyLocal === "number" &&
    Number.isInteger(legacyLocal) &&
    legacyLocal > (counters.LOCAL ?? 0)
  )
    counters.LOCAL = legacyLocal;
  const legacyGroup = meta.groupTicketCounter;
  if (
    typeof legacyGroup === "number" &&
    Number.isInteger(legacyGroup) &&
    legacyGroup > (counters.GROUP ?? 0)
  )
    counters.GROUP = legacyGroup;
  return counters;
}

function boardOf(card: Card): BoardKey {
  return card.boardKey ?? DEFAULT_BOARD_KEY;
}

function inScope(card: Card, scope: BoardScope): boolean {
  return scope === ALL_BOARDS || boardOf(card) === scope;
}

/** The id prefix of a new group. See docs/adr/board-metadata.md. */
function groupPrefix(board: BoardKey): string {
  return board === DEFAULT_BOARD_KEY ? "GROUP" : board;
}

export class BoardUnavailableError extends Error {
  constructor(readonly board: BoardKey) {
    super(`board ${board} does not exist or is archived`);
  }
}

export type MoveCardBoardRefusal =
  | "unknown-card"
  | "unknown-board"
  | "same-board"
  | "board-archived"
  | "linear-card"
  | "grouped-card"
  | "blocked-links"
  | "card-starting";

export type MoveCardBoardResult =
  | { ok: true; card: Card }
  | { ok: false; reason: MoveCardBoardRefusal };

export type DeleteBoardResult =
  | { ok: true; cards: Card[] }
  | {
      ok: false;
      reason:
        | "unknown-board"
        | "default-board"
        | "board-not-archived"
        | "sessions-running"
        | "board-changed";
    };

/**
 * Delete the card fields that only the removed board orchestrator wrote.
 *
 * @remarks A card loaded or restored from an older build's data can still carry them.
 */
function dropOrchestratorFields(card: Card): void {
  const legacy = card as unknown as Record<string, unknown>;
  for (const field of [
    "createdByOrchestrator",
    "ownerOrchestrator",
    "startQueued",
    "dependsOn",
    "shipFlow",
  ]) {
    delete legacy[field];
  }
}

function writeSessionState(session: Session, state: SupervisorState): void {
  session.state = state;
  if (state !== "working" && state !== "permission_prompt")
    delete session.turnStartedAt;
}

class BoardStore extends EventEmitter {
  private readonly cards = new Map<string, Card>();
  private syncedAt: string | null = null;
  private syncWarning: string | null = null;
  /**
   * Network-level poll-failure flag (transport error, not a data/auth error) — mirrors
   * `syncWarning`'s posture exactly: rides the wire (SSE/REST) so the header can flip to
   * "Reconnecting…" immediately, but is transient runtime state, never persisted to disk.
   * Set true by the poller's TypeError branch, cleared on any successful poll or a
   * RateLimited response (both prove the network is reachable).
   * @see docs/ARCHITECTURE.md#linear-sync
   */
  private syncUnreachable = false;
  private pollIntervalMs: number | null = null;
  private cleanupDelayMs = DEFAULT_CLEANUP_DELAY_DAYS * MS_PER_DAY;
  private archiveRetentionDays = DEFAULT_ARCHIVE_RETENTION_DAYS;
  private editors: { code: boolean; cursor: boolean } = {
    code: false,
    cursor: false,
  };
  private enabledSourceIds: string[] = [];
  private pushoverGap: PushoverGap | null = null;
  private workspaceFolders: string[] = [];
  private lastUsedFolder: string | null = null;
  private identifierCounters: Record<string, number> = {};
  private sourceCursors: Record<string, SourceCursor> = {};
  private doneStopApplied = false;
  private readonly items = new Map<string, Item>();
  private readonly resolvedAt = new Map<string, number>();
  private readonly boards = new Map<string, Board>();
  private readonly aliases = new Map<string, string>();
  private pendingItemUpserts: Item[] = [];
  private pendingHistoryWrites: HistoryWrite[] = [];
  private schemaVersion = 0;
  private queue: Promise<void> = Promise.resolve();
  private db!: BoardDb;
  private queueDb?: BoardDb;
  private readonly inFlightStarts = new Set<string>();
  private readonly pushesInFlight = new Set<string>();
  private readonly inFlightSyncs = new Set<string>();
  private readonly inFlightCleanups = new Set<string>();
  private readonly warnedOrphanFlatSessions = new Set<string>();
  private readonly warnedOrphanDueCards = new Set<string>();
  private releaseHookToken: (
    token: string,
    cardId: string,
    sessionId: string | undefined,
  ) => void = () => {};

  /** Wire the hook-token releaser at boot. See docs/adr/board-secrets.md. */
  setHookTokenReleaser(
    release: (
      token: string,
      cardId: string,
      sessionId: string | undefined,
    ) => void,
  ): void {
    this.releaseHookToken = release;
  }

  private removeCardRecord(id: string): void {
    for (const session of this.cards.get(id)?.sessions ?? [])
      this.emit("session-removed", session.id);
    this.messageQueue().records?.delete(id, true);
    this.cards.delete(id);
  }

  /** Clear a card's hookToken AND unregister it. See docs/adr/board-secrets.md. */
  private clearHookToken(card: Card, sessionId?: string): void {
    const resolvedId = sessionId ?? card.activeSessionId;
    const target = card.sessions?.find((s) => s.id === resolvedId);
    if (target?.hookToken)
      this.releaseHookToken(target.hookToken, card.id, resolvedId);
    this.setActiveSession(card, { hookToken: undefined }, sessionId);
    if (target) target.hookRoutedAt = undefined;
    if (resolvedId === card.activeSessionId) card.hookRoutedAt = undefined;
  }

  /**
   * The single projection chokepoint (`NEW-21`): the six flat session fields on `Card` —
   * `tmuxSession`, `ttydPort`, `hookToken`, `claudeSessionId`, `workspacePath`, `workspace` — are a
   * PROJECTION of the card's ACTIVE session record, and this is the ONLY method in the codebase
   * that may assign them. Every write site funnels its field(s) through this call instead of
   * assigning the card directly.
   * @remarks `updatedAt` means what {@link Session} says it means — the timestamp of the record's
   * last FIELD MUTATION, not of the last mutator call. It is re-stamped only when the patch
   * actually changes a value, so the no-op patches this chokepoint legitimately receives
   * (`clearHookToken` on a card whose token is already `undefined`, `clearStaleTtydPort` on a
   * card with no port) leave it alone. A consumer using
   * `updatedAt` to detect real change — a diff, a staleness heuristic, a "last activity" line —
   * can therefore trust it. On the mint path it is not re-stamped at all, which is what keeps the
   * same-instant promise below literally true rather than true-unless-the-two-clock-reads-straddle-
   * a-millisecond.
   * @remarks Create-if-absent minting: if no session resolves from `card.activeSessionId` AND
   * `patch` carries at least one defined value, a fresh {@link Session} is minted (opaque
   * `randomUUID()` id, `createdAt`/`updatedAt` stamped to the same instant) and appended to
   * `card.sessions`, with `card.activeSessionId` set to its id in the SAME synchronous block — so
   * no interleaving can ever observe `sessions` without an active pointer, or an active pointer
   * naming a session that does not exist. The mint is guarded by an ALL-UNDEFINED-PATCH check: if
   * no session resolves and every value in `patch` is `undefined`, nothing is minted — without
   * this, `hydrateFromParsed`'s To-Do `ttydPort` correction would mint an empty session record on
   * every To Do card at boot, contradicting the invariant that a card with no session owns zero
   * session records.
   * @remarks The mirror at the end is guarded, not unconditional. If no session resolves AND the
   * patch mints nothing, writing `active?.field` into all six flat fields would set every one of
   * them to `undefined` — a silent, event-free destruction of `workspacePath`/`workspace` that
   * makes the card's session unrecoverable (`SessionLostSection`'s Resume affordance reads
   * `card.workspacePath`; the Restart route 400s on a missing `card.workspace`). No current call
   * site reaches that state — post-migration every card holding flat fields also holds a
   * resolvable record — but that is a property inherited from the migration's completeness, not
   * one this method asserts, so it asserts it: a card holding flat session state with no
   * resolvable record is a corrupt card, and this logs and refuses rather than quietly erasing
   * what is left. Cards with no flat state fall through to the mirror as before, which is what
   * keeps the boot-time To-Do `ttydPort` correction working.
   * @remarks Clear-in-place: a mutator that clears session fields (`markSessionLost`,
   * `recordResumeFailure`, `recordCleanupWarning`, `finishCleanup`) sets those fields to
   * `undefined` ON the existing active session record. It NEVER removes the record from
   * `card.sessions` and NEVER clears `card.activeSessionId` — this reproduces today's exact
   * semantics (one record whose individual fields may legitimately be undefined) and defers the
   * dead-session removal/tombstone question to the phases that own liveness and cleanup.
   * @remarks `targetSessionId` (Phase 91) lets a caller address a SPECIFIC session record instead
   * of the card's active one — defaulting to `card.activeSessionId` when omitted, so every
   * pre-Phase-91 call site keeps its exact prior behaviour. The mint-on-absent branch fires ONLY
   * when `targetSessionId` is omitted: an explicit id that resolves to nothing is a caller bug
   * (a stale or foreign session id), not a mint trigger, and hits the SAME
   * `console.error`-and-refuse branch below rather than silently minting a record under an id the
   * caller does not actually own.
   * @remarks `promoteTarget` (Phase 91) repoints `card.activeSessionId` at the resolved target
   * BEFORE the closing six-field re-derivation, so the promotion and the mirror it feeds land in
   * the SAME synchronous call — no interleaving can ever observe a card whose flat projection
   * still mirrors the just-cleared session. `promoteTarget` is meaningless without an explicit
   * `targetSessionId`; passing it `true` with no target is a caller bug and hits the same
   * `console.error`-and-refuse branch.
   * @remarks `mintSibling` (Phase 94) mints a NEW session record for a card that already has an
   * active one — the capability the pre-existing mint-on-absent branch cannot provide, since that
   * branch fires only when `card.activeSessionId` resolves to nothing at all (a card's very first
   * session). `mintSibling` mints unconditionally, bypassing that guard, and deliberately OMITS
   * the `card.activeSessionId = active.id` assignment the original mint branch always makes —
   * mint without promote, the mirror image of `promoteTarget`'s promote without mint. A reserved
   * session must not become the active one until its saga succeeds; promotion happens later, via
   * a separate `promoteTarget` call once the saga completes. `mintSibling` requires
   * `targetSessionId` to be omitted — minting AND addressing an explicit target in the same call
   * is a caller bug, refused the same way the other two guards above refuse. The method's return
   * value (the resolved or minted record's id, `undefined` on any refusal branch) exists so a
   * mint-only caller like `reserveNewSession` can learn the id it just minted.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  private setActiveSession(
    card: Card,
    patch: Partial<Omit<Session, "id" | "createdAt" | "updatedAt">>,
    targetSessionId?: string,
    promoteTarget = false,
    mintSibling = false,
  ): string | undefined {
    if (promoteTarget && targetSessionId === undefined) {
      console.error(
        `[store] card ${card.id}: promoteTarget requires an explicit targetSessionId, refusing to project`,
      );
      return undefined;
    }
    if (mintSibling && targetSessionId !== undefined) {
      console.error(
        `[store] card ${card.id}: mintSibling requires targetSessionId to be omitted, refusing to project`,
      );
      return undefined;
    }
    const resolvedId = targetSessionId ?? card.activeSessionId;
    let active = card.sessions?.find((s) => s.id === resolvedId);
    const patchHasValue = Object.values(patch).some((v) => v !== undefined);
    let minted = false;
    if (mintSibling) {
      const now = new Date().toISOString();
      active = {
        provider: DEFAULT_PROVIDER_ID,
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
      };
      card.sessions = card.sessions ?? [];
      card.sessions.push(active);
      minted = true;
    } else if (!active && targetSessionId === undefined && patchHasValue) {
      const now = new Date().toISOString();
      active = {
        provider: DEFAULT_PROVIDER_ID,
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
      };
      card.sessions = card.sessions ?? [];
      card.sessions.push(active);
      card.activeSessionId = active.id;
      minted = true;
    }
    if (active) {
      const record = active;
      const entries = Object.entries(patch) as [
        keyof typeof patch,
        Session[keyof typeof patch],
      ][];
      const changed = entries.some(([key, value]) => record[key] !== value);
      Object.assign(record, patch);
      if (changed && !minted) record.updatedAt = new Date().toISOString();
      if (promoteTarget) card.activeSessionId = record.id;
    } else if (
      targetSessionId !== undefined ||
      card.tmuxSession != null ||
      card.workspacePath != null
    ) {
      console.error(
        `[store] card ${card.id}: no session resolves for ${targetSessionId !== undefined ? `explicit target ${targetSessionId}` : "the active pointer, but flat session fields are set"}, refusing to project`,
      );
      return undefined;
    }
    const mirrored = card.sessions?.find((s) => s.id === card.activeSessionId);
    card.tmuxSession = mirrored?.tmuxSession;
    card.ttydPort = mirrored?.ttydPort;
    card.hookToken = mirrored?.hookToken;
    card.claudeSessionId = mirrored?.claudeSessionId;
    card.workspacePath = mirrored?.workspacePath;
    card.workspace = mirrored?.workspace;
    return active?.id;
  }

  /**
   * Reconcile every card whose flat projection disagrees with its active session record, at boot,
   * before any reader sees a card (`SESS-05`). Returns one `id (fields…)` line per repaired card,
   * for the caller to log; the empty array means the board was already consistent.
   *
   * The divergence this repairs is what an OLDER dispatch build does to a migrated board. dispatch
   * ships via npx, so one machine updating before another is ordinary, and the two builds share
   * `~/.dispatch/board.db`. A v2.9 build reads a v3.0 card fine — the flat fields are all still
   * there — and round-trips `sessions`/`activeSessionId` as opaque JSON it never touches, but it
   * writes the flat fields DIRECTLY, having no {@link BoardStore.setActiveSession}. Its boot-time
   * reconcile alone is enough: a card whose tmux session is gone gets `tmuxSession`, `ttydPort` and
   * `hookToken` cleared flat while the session record goes on claiming all three.
   *
   * @remarks Repair, not refusal, and the direction is not a coin flip. Refusing here would be
   * useless in the only direction that matters: this is the newer build, the damage has already
   * happened, and refusing to open would strand the user on a board whose ONLY other reader is the
   * older build that caused the divergence — pushing them toward the damaging build rather than
   * away from it. So it repairs; {@link assertSchemaOpenable} is the refusal, and it covers the
   * opposite direction. The direction of the copy is forced rather than chosen: the flat field is
   * the one the older build wrote, so it is the newer value, and the session record is the stale
   * one. The reverse copy would resurrect a dead tmux session name, a stale ttyd port, and a hook
   * token the card no longer believes it holds.
   * @remarks Runs on EVERY boot, deliberately unconditioned on `schemaVersion`. Gating it on the
   * version counter would make it dead on arrival, because the version counter is the exact thing
   * an older build defeats: v2.9's `buildMeta()` has no `schemaVersion` field, so its persist drops
   * the key outright and the next boot reads `0` — which does make the version gate fire, but
   * `needsSessionEntityMigration()` then finds every card already carrying `sessions` and the pass
   * correctly does nothing. Version-equal or version-behind, the drift survives either way; only a
   * check whose subject is the DATA can see it.
   * @remarks Loud by construction and safe to re-run: the caller logs every repaired card id and
   * the field NAMES that moved (never values — `hookToken` is a secret). It mints no session ids
   * and adds or removes no session records on an already-migrated card, and once a card is
   * repaired the two sides serialize identically, so the next boot finds no drift and re-stamps
   * nothing. A card holding flat state but no resolvable record is the one shape this cannot
   * silently fix; it falls through to `setActiveSession`'s own mint-or-refuse branches, which
   * either mint a record for it or log and refuse rather than erasing what is left.
   * @see docs/ARCHITECTURE.md#downgrade-safety
   */
  private repairDowngradeDrift(cards: Card[]): string[] {
    const repaired: string[] = [];
    for (const card of cards) {
      const active = card.sessions?.find((s) => s.id === card.activeSessionId);
      const drifted = PROJECTED_SESSION_FIELDS.filter((field) =>
        projectionDrifted(card[field], active?.[field]),
      );
      if (drifted.length === 0) continue;
      this.setActiveSession(card, {
        tmuxSession: card.tmuxSession,
        ttydPort: card.ttydPort,
        hookToken: card.hookToken,
        claudeSessionId: card.claudeSessionId,
        workspacePath: card.workspacePath,
        workspace: card.workspace,
      });
      repaired.push(`${card.id} (${drifted.join(", ")})`);
    }
    return repaired;
  }

  /** Fan a group card's column write out to its members. See docs/adr/group-restore.md. */
  private mirrorMemberColumn(card: Card, column: Column): void {
    if (!card.memberIds || card.memberIds.length === 0) return;
    for (const id of card.memberIds) {
      const member = this.cards.get(id);
      if (member && boardOf(member) === boardOf(card)) {
        member.column = column;
        delete member.inboxDismissedAt;
      }
    }
  }

  /**
   * Enqueue a mutation. The chained promise guarantees single-writer ordering — WAL gives
   * transaction atomicity, NOT the Map read-modify-write serialization or the SSE broadcast
   * ordering, so the queue is retained even though each persist is now transactional. The
   * in-memory Map is the source of truth: the broadcast (step 4) MUST fire even when the
   * persist (step 3) fails, or SSE clients silently diverge from the state that GET /api/board
   * already reports. A failed persist is logged (the log prints only the write error, never
   * snapshot contents — the DB carries per-session hook tokens) and simply retried by the next
   * mutation's write. The persist consumes the FULL card set (`this.cards.values()`, INCLUDING
   * hookToken); the broadcast emits the REDACTED wire snapshot (snapshot()), so secrets reach
   * the DB but never an SSE frame. Errors are caught inside the chain so one failed step can
   * never break the queue for subsequent mutations. Ahead of the write, an hourly best-effort
   * SQLite snapshot is folded into the backup chain (backupTick is itself never-throw, so a
   * backup failure can never fail the write or the broadcast; it is a no-op the rest of the hour).
   * @remarks Return `null` only when nothing changed, so the queue can skip the write and broadcast.
   * An empty event list still saves the card and sends `change` even if the write fails.
   * Send `activity` only for saved events so clients can read them from GET /api/events.
   * @remarks `BOARD-08`: `change` is emitted with NO payload — deliberately, since Plan 82-02.
   * Once different SSE connections legitimately want different `doneLimit` windows, a single
   * pre-built snapshot can no longer serve them all; leaving one attached to the event would be a
   * loaded gun; a broadcast listener could accidentally reuse it and silently prune every
   * connection back to the default window (the "load-more amnesia" bug). Every listener must call
   * `store.snapshot(board, { doneLimit })` itself, once per distinct window.
   * @see docs/ARCHITECTURE.md#single-writer-store
   */
  private enqueue(
    mutator: () => Omit<ActivityEvent | AccountActivityEvent, "id">[] | null,
  ): Promise<void> {
    this.queue = this.queue
      .then(async () => {
        const events = mutator();
        if (events === null) return;
        this.rebuildAliases();
        const itemUpserts = this.pendingItemUpserts;
        this.pendingItemUpserts = [];
        const historyWrites = this.pendingHistoryWrites;
        this.pendingHistoryWrites = [];
        await this.db.backupTick();
        let broadcast: (ActivityEvent | AccountActivityEvent)[] = [];
        try {
          const ids = this.db.persist(
            [...this.cards.values()],
            this.buildMeta(),
            events,
            itemUpserts.length > 0 ? { upserts: itemUpserts } : undefined,
            [...this.boards.values()],
            historyWrites,
          );
          if (ids.length === events.length) {
            broadcast = events.map(
              (e, i) =>
                ({ ...e, id: ids[i] }) as ActivityEvent | AccountActivityEvent,
            );
          }
        } catch (err) {
          const requeued = new Map(
            [...itemUpserts, ...this.pendingItemUpserts].map((i) => [i.id, i]),
          );
          this.pendingItemUpserts = [...requeued.values()];
          this.pendingHistoryWrites = [
            ...historyWrites,
            ...this.pendingHistoryWrites,
          ];
          console.error(
            "[store] persist failed (in-memory state still broadcast):",
            err,
          );
        }
        this.emit("change");
        for (const ev of broadcast) this.emit("activity", ev);
      })
      .catch((err: unknown) => {
        console.error("[store] mutation failed:", err);
      });
    return this.queue;
  }

  private event(
    type: EventType,
    partial: Partial<Omit<ActivityEvent, "id" | "type" | "ts">> = {},
  ): Omit<ActivityEvent, "id"> {
    return {
      type,
      ts: new Date().toISOString(),
      cardId: partial.cardId ?? null,
      fromCol: partial.fromCol ?? null,
      toCol: partial.toCol ?? null,
      reason: partial.reason ?? null,
      source: partial.source ?? null,
      ...(partial.pausedPids ? { pausedPids: partial.pausedPids } : {}),
      ...(partial.pausedAt ? { pausedAt: partial.pausedAt } : {}),
      boardKey:
        partial.boardKey ??
        (partial.cardId != null
          ? this.cards.get(partial.cardId)?.boardKey
          : undefined) ??
        DEFAULT_BOARD_KEY,
    };
  }

  private identifierTaken(id: string): boolean {
    if (this.cards.has(id) || this.db.getArchive(id)) return true;
    for (const card of this.cards.values()) {
      if (card.identifier === id || card.formerIdentifiers?.includes(id))
        return true;
    }
    return false;
  }

  /** Rebuild the redirect index. See docs/adr/board-metadata.md. */
  private rebuildAliases(): void {
    this.aliases.clear();
    for (const card of this.cards.values()) {
      if (!card.formerIdentifiers?.length) continue;
      for (const alias of [card.identifier, ...card.formerIdentifiers])
        if (alias !== card.id && !this.cards.has(alias))
          this.aliases.set(alias, card.id);
    }
  }

  private nextIdentifier(prefix: string): string {
    let next = (this.identifierCounters[prefix] ?? 0) + 1;
    while (this.identifierTaken(`${prefix}-${next}`)) next += 1;
    this.identifierCounters[prefix] = next;
    return `${prefix}-${next}`;
  }

  private buildMeta(): BoardMeta {
    return {
      syncedAt: this.syncedAt,
      workspaceFolders: this.workspaceFolders,
      lastUsed: this.lastUsedFolder,
      identifierCounters: { ...this.identifierCounters },
      localTicketCounter: this.identifierCounters.LOCAL ?? 0,
      groupTicketCounter: this.identifierCounters.GROUP ?? 0,
      schemaVersion: this.schemaVersion,
      sourceCursors: { ...this.sourceCursors },
      doneStopApplied: this.doneStopApplied,
    };
  }

  /**
   * Open the board database and hydrate the in-memory Map from it. On first boot with a legacy
   * board.json and an empty DB, import the file's cards + meta in ONE transaction, then rename it
   * to board.json.pre-sqlite (never read again — STORE-02); a fresh install with no board.json
   * and an empty DB hydrates an empty board with no error. A corrupt primary self-heals inside
   * openBoardDb (renamed to board.db.corrupt, restored from the newest clean snapshot with a loud
   * named log — STORE-04), so this path never throws on a bad file. The DB rows feed the SAME
   * hydrateFromParsed used before, so interrupted-provisioning -> retryable startError, the
   * unconditional `terminalError` reset, and the column-guarded `ttydPort` handling (ROBU-01)
   * happen identically on the import and DB-row paths.
   *
   * Between reading the raw rows and hydrating them, the session-entity boot migration runs
   * (SESS-04, `NEW-21`): every v2.9-shaped card gets projected into exactly one `Session` record
   * behind `card.activeSessionId`, BEFORE `hydrateFromParsed` — the point any reader first sees a
   * card — ever runs.
   * @remarks `needsSessionEntityMigration()` — a test on the DATA, not on the version counter — is
   * what gates the snapshots and the pass, so a board carrying an unmigrated card is migrated
   * whatever `meta.schemaVersion` claims. The counter still decides whether the version bump has to
   * be persisted, but it is deliberately not the gate: an older build's persist drops the key
   * entirely, so a counter-gated pass would run on a board that needs nothing and skip one that
   * does. Idempotency is preserved by the pass itself, which is per-card idempotent — a card
   * already carrying `sessions` is skipped untouched and can never have an id re-minted — so a
   * second boot still reproduces the same session count and the same session ids.
   * @remarks When migration IS due, the two reversibility snapshots run in the approved order — the
   * cheap never-rotated `snapshotPreV3()` copy FIRST, then the forced `backupTick(true)` fold into
   * the rotating chain — so even if the (contractually never-throwing) forced tick somehow threw,
   * the retained snapshot already landed on disk. Both are skipped when nothing on the board needs
   * migrating (a fresh install, or a board with no session-bearing card). The migrated in-memory
   * state is persisted through the EXISTING transactional `enqueue`/`persist` path rather than a
   * separate raw-SQL write, so a crash mid-persist rolls back to the unmigrated, version-0 meta row
   * and the next boot re-runs the pass cleanly — a half-migrated database is impossible.
   * @remarks Two downgrade guards bracket the pass, covering opposite directions (`SESS-05`):
   * {@link assertSchemaOpenable} refuses outright, before anything is read or written, when the
   * board came from a NEWER build than this one; {@link BoardStore.repairDowngradeDrift} reconciles
   * the projection an OLDER build desynced, and runs after the migration so a card it has to repair
   * is guaranteed to own a session record by then.
   * @see docs/ARCHITECTURE.md#downgrade-safety
   * @see docs/ARCHITECTURE.md#single-writer-store
   */
  async load(): Promise<void> {
    this.queueDb ??= openBoardDb();
    this.db = this.queueDb;
    if (this.db.cardCount() === 0 && fs.existsSync(BOARD_PATH)) {
      try {
        const parsed = JSON.parse(
          await fs.promises.readFile(BOARD_PATH, "utf8"),
        ) as Partial<BoardSnapshot>;
        this.db.importParsed(parsed);
        await fs.promises.rename(BOARD_PATH, `${BOARD_PATH}.pre-sqlite`);
        console.log(
          `[store] imported board.json into board.db and renamed it to ${BOARD_PATH}.pre-sqlite.`,
        );
      } catch (err) {
        console.warn(
          `[store] board.json at ${BOARD_PATH} was unreadable/unparseable, skipping import, starting from the database:`,
          (err as Error).message,
        );
      }
    }
    const { cards, meta } = this.db.readAll();
    const persistedSchemaVersion =
      typeof meta.schemaVersion === "number" ? meta.schemaVersion : 0;
    assertSchemaOpenable(persistedSchemaVersion);
    let migratedCount = 0;
    if (needsSessionEntityMigration(cards)) {
      this.db.snapshotPreV3();
      await this.db.backupTick(true);
      migratedCount = migrateCardsToSessionEntity(cards);
    }
    this.schemaVersion = STORE_SCHEMA_VERSION;
    const repaired = this.repairDowngradeDrift(cards);
    const nodesMigrated = migrateClaudeSessionNodes(cards);
    this.hydrateFromParsed({
      cards,
      syncedAt: meta.syncedAt ?? null,
      workspaceFolders: meta.workspaceFolders,
      lastUsed: meta.lastUsed,
    });
    this.identifierCounters = seedIdentifierCounters(meta);
    this.sourceCursors = { ...(meta.sourceCursors ?? {}) };
    this.doneStopApplied = meta.doneStopApplied === true;
    this.items.clear();
    for (const item of this.db.readAllItems()) this.items.set(item.id, item);
    this.boards.clear();
    for (const board of this.db.readBoards()) this.boards.set(board.key, board);
    console.log(`[store] loaded ${this.cards.size} card(s) from board.db.`);
    if (migratedCount > 0) {
      console.log(
        `[store] session-entity migration: migrated ${migratedCount} card(s), schema version now ${this.schemaVersion}.`,
      );
    }
    if (repaired.length > 0) {
      console.warn(
        `[store] downgrade repair: ${repaired.length} card(s) had flat session fields that ` +
          `disagreed with their active session record, an older dispatch build wrote this ` +
          `board. Reconciled the record to the flat value for: ${repaired.join("; ")}.`,
      );
    }
    if (nodesMigrated > 0) {
      console.log(
        `[store] conversation-node migration: ${nodesMigrated} session record(s) gained a claudeSessions node.`,
      );
    }
    if (
      migratedCount > 0 ||
      persistedSchemaVersion < STORE_SCHEMA_VERSION ||
      repaired.length > 0 ||
      nodesMigrated > 0
    )
      await this.enqueue(() => []);
  }

  /** Apply a parsed snapshot to the in-memory Map. See docs/adr/ttyd-ownership.md. */
  private hydrateFromParsed(parsed: Partial<BoardSnapshot>): void {
    const loaded = Array.isArray(parsed.cards) ? parsed.cards : [];
    this.cards.clear();
    for (const card of loaded) {
      if (card && typeof card.id === "string") {
        card.boardKey ??= DEFAULT_BOARD_KEY;
        const legacy = card as unknown as Record<string, unknown>;
        if (legacy.column === "in_planning") {
          card.column = card.tmuxSession ? "in_progress" : "todo";
        }
        delete legacy.mode;
        delete legacy.planReady;
        delete legacy.previews;
        delete legacy.previewsUnknown;
        dropOrchestratorFields(card);
        for (const session of card.sessions ?? []) {
          if (session.viewSession !== undefined) {
            delete session.viewSession;
            this.setActiveSession(card, { ttydPort: undefined }, session.id);
          }
          delete session.turnStartedAt;
          const legacySession = session as unknown as Record<string, unknown>;
          delete legacySession.previews;
          delete legacySession.previewsUnknown;
        }
        if (
          card.startIntent &&
          typeof card.startIntent === "object" &&
          "targetColumn" in card.startIntent
        ) {
          card.startIntent = { playbook: card.startIntent.playbook };
        }
        if (card.provisioningStep != null) {
          const intent = card.provisioningIntent;
          const owner = card.sessions?.find((s) => s.id === intent?.sessionId);
          if (owner?.provider === "codex") {
            writeSessionState(owner, "stopped");
            owner.codexStopPending = true;
            if (owner.id === card.activeSessionId) card.sessionLost = true;
          }
          card.startError = {
            ...(intent && { provider: intent.provider }),
            ...(intent?.newSession && { newSession: true }),
            ...(!intent?.newSession &&
              intent?.sessionId && { sessionId: intent.sessionId }),
            step: "interrupted",
            stderr:
              "The server restarted while this start was still provisioning. Any partially-created worktrees or session were left in place. Retry to reconcile and continue.",
            variant: "generic",
          };
          card.provisioningStep = null;
          delete card.provisioningIntent;
        }
        if (card.column === "todo" && card.ttydPort != null) {
          this.setActiveSession(card, { ttydPort: undefined });
        }
        card.terminalError = null;
        card.syncing = undefined;
        this.cards.set(card.id, card);
      }
    }
    this.rebuildAliases();
    this.syncedAt =
      typeof parsed.syncedAt === "string" ? parsed.syncedAt : null;
    this.workspaceFolders = Array.isArray(parsed.workspaceFolders)
      ? parsed.workspaceFolders
      : [];
    this.lastUsedFolder =
      typeof parsed.lastUsed === "string" ? parsed.lastUsed : null;
  }

  /** Build the FULL persisted snapshot. See docs/adr/board-secrets.md. */
  private persistSnapshot(): Omit<BoardSnapshot, "boardKey"> {
    const all = [...this.cards.values()];
    const todo = all.filter((c) => c.column === "todo").sort(compareTodoOrder);
    const rest = all.filter((c) => c.column !== "todo");
    return {
      cards: [...todo, ...rest],
      syncedAt: this.syncedAt,
      syncWarning: this.syncWarning,
      syncUnreachable: this.syncUnreachable,
      pollIntervalMs: this.pollIntervalMs ?? undefined,
      editors: this.editors,
      workspaceFolders: this.workspaceFolders,
      lastUsed: this.lastUsedFolder,
    };
  }

  /**
   * Build the canonical WIRE snapshot (SSE frames + REST reads) — the single read-path chokepoint
   * for ordering, redaction, AND windowing (`BOARD-08`). The To Do cards are sorted with
   * compareTodoOrder on this read path; other columns carry no Phase-1 ordering decision (the
   * frontend re-partitions by `column`, so cross-column concat order is irrelevant). A bare call
   * (`opts` omitted) returns the FULL, un-windowed set of the board, so internal readers (e.g.
   * `adapters/terminal-proxy.ts`, `adapters/ttyd.ts`) keep working unchanged; only
   * `opts.doneLimit` windows the Done column, and only the two wire endpoints
   * (`GET /api/board`, `GET /api/stream`) opt in.
   * `doneCounts` is computed from the FULL set on every call regardless of windowing, so the
   * column badge and the Phase 81 awaiting/cleaned split stay truthful even when fewer Done cards
   * ride the wire than exist. A Done GROUP MEMBER rides the wire whenever its parent does — it is
   * dropped only when its parent is a top-level Done card sitting outside the page — so
   * `membersOf()` never sees a half-populated group (RESEARCH Open Question 1).
   * SECURITY: this is the single outbound chokepoint — each kept card is redacted via
   * {@link redactCard}, so the per-session hook-auth secret never rides an SSE frame or a REST
   * response, from the card OR from any session copy (only the persisted board.json carries it).
   * `sessionSummaries` is a field-picked projection, never a spread, so a future `Session` field
   * cannot leak through it. Redact future secret-adjacent card fields there (hookRoutedAt was
   * considered and deliberately rides the wire — a non-secret timestamp).
   * @see docs/ARCHITECTURE.md#sse-transport
   */
  snapshot(board: BoardKey, opts?: { doneLimit?: number }): BoardSnapshot {
    const all = this.persistSnapshot();
    const { folders, lastUsed } = this.getWorkspaceFolders(board);
    const snap = {
      ...all,
      cards: all.cards.filter((c) => boardOf(c) === board),
      workspaceFolders: folders,
      lastUsed,
    };
    const cardCount = snap.cards.length;
    const ticketCount = snap.cards.filter(isTicketCard).length;
    const doneTop = snap.cards.filter(
      (c) => c.column === "done" && c.groupId == null,
    );
    const awaitingCount = doneTop.filter(isAwaitingCleanup).length;
    const doneCounts = {
      awaiting: awaitingCount,
      cleaned: doneTop.length - awaitingCount,
      total: doneTop.length,
    };
    let kept = snap.cards;
    if (opts?.doneLimit != null) {
      const outOfWindow = new Set(
        [...doneTop]
          .sort(compareDoneOrder)
          .slice(opts.doneLimit)
          .map((c) => c.id),
      );
      kept = snap.cards.filter(
        (c) =>
          c.column !== "done" ||
          (c.groupId == null && !outOfWindow.has(c.id)) ||
          (c.groupId != null && !outOfWindow.has(c.groupId)),
      );
    }
    const gap = this.pushoverMissing();
    return {
      ...snap,
      boardKey: board,
      cardCount,
      ticketCount,
      cards: kept.map((c) =>
        this.inFlightCleanups.has(c.id)
          ? { ...redactCard(c), cleaningUp: true }
          : redactCard(c),
      ),
      doneCounts,
      items: this.wireItems().filter((i) => {
        if (i.state !== "done") return true;
        const held =
          i.source === "github" && i.cardId !== undefined
            ? this.cards.get(i.cardId)
            : undefined;
        return held !== undefined && held.column !== "done";
      }),
      enabledSources: this.enabledSourceIds,
      ...(gap ? { pushoverMissing: gap } : {}),
    };
  }

  wireItems(): Item[] {
    const now = new Date().toISOString();
    return [...this.items.values()]
      .map((item) => wakeItem(item, now))
      .sort(
        (a, b) =>
          b.priority - a.priority || b.createdAt.localeCompare(a.createdAt),
      )
      .map(redactItem);
  }

  /** Record the static poll interval (ms) at boot. See docs/adr/board-writes.md. */
  setPollInterval(ms: number): void {
    this.pollIntervalMs = ms;
  }

  /** Set the deferred-cleanup delay. See docs/adr/cleanup-outcomes.md. */
  setCleanupDelayDays(days: number): void {
    this.cleanupDelayMs = days * MS_PER_DAY;
  }

  /**
   * Days an archived group survives before the automatic sweep deletes it.
   *
   * @remarks 0 means never.
   */
  setArchiveRetentionDays(days: number): void {
    this.archiveRetentionDays = days;
  }

  getArchiveRetentionDays(): number {
    return this.archiveRetentionDays;
  }

  /** Record editor availability at boot. See docs/adr/board-writes.md. */
  setEditors(e: { code: boolean; cursor: boolean }): void {
    this.editors = e;
  }

  /**
   * One source's stored poll cursors.
   *
   * @remarks Keyed by target id without the source prefix.
   */
  getSourceCursors(sourceId: string): Record<string, SourceCursor> {
    const prefix = `${sourceId}:`;
    return Object.fromEntries(
      Object.entries(this.sourceCursors)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, entry]) => [key.slice(prefix.length), { ...entry }]),
    );
  }

  /**
   * Replace every stored cursor of one source.
   *
   * @remarks A target the source no longer polls loses its entry, so the meta row never grows
   * without bound.
   */
  setSourceCursors(
    sourceId: string,
    cursors: Record<string, SourceCursor>,
  ): Promise<void> {
    const prefix = `${sourceId}:`;
    return this.enqueue(() => {
      const next = Object.fromEntries(
        Object.entries(this.sourceCursors).filter(
          ([key]) => !key.startsWith(prefix),
        ),
      );
      for (const [key, entry] of Object.entries(cursors)) {
        next[prefix + key] = { ...entry };
      }
      this.sourceCursors = next;
      return [];
    });
  }

  /**
   * Record which sources the registry enabled.
   *
   * @remarks The Inbox can tell an empty feed from no feed. A change is broadcast so open pages
   * see a source switched on or off at once.
   */
  setEnabledSources(ids: string[]): void {
    const next = [...ids];
    const same =
      next.length === this.enabledSourceIds.length &&
      next.every((id, i) => id === this.enabledSourceIds[i]);
    this.enabledSourceIds = next;
    if (!same) this.emit("change");
  }

  /**
   * Record the empty Pushover names so every board shows one attention item for them.
   *
   * @remarks The gap lives in memory only. `since` stays while the gap lasts and an unchanged
   * list does not broadcast.
   */
  setPushoverMissing(names: readonly string[], now: Date = new Date()): void {
    const current = this.pushoverGap;
    if (
      current !== null &&
      current.names.length === names.length &&
      current.names.every((name, i) => name === names[i])
    ) {
      return;
    }
    if (names.length === 0) {
      if (current === null) return;
      this.pushoverGap = null;
    } else {
      this.pushoverGap = {
        names: [...names],
        since: current?.since ?? now.toISOString(),
      };
    }
    this.emit("change");
  }

  pushoverMissing(): PushoverGap | null {
    return this.pushoverGap === null
      ? null
      : { ...this.pushoverGap, names: [...this.pushoverGap.names] };
  }

  /** Flip the network-unreachable flag. See docs/adr/board-writes.md. */
  setSyncUnreachable(flag: boolean): Promise<void> {
    return this.enqueue(() => {
      this.syncUnreachable = flag;
      return [];
    });
  }

  hasCard(id: string): boolean {
    return this.getCard(id) !== undefined;
  }

  /** List the upstream ids the poller's by-id refresh should request. See docs/adr/card-sync.md. */
  trackedIssueIds(
    scope: BoardScope,
    sourceId: string,
    returnedIds: ReadonlySet<string>,
    limit = 1000,
  ): string[] {
    const now = Date.now();
    const tier = (c: Card): number =>
      (c.column === "done" ? 2 : 0) + (c.goneFromLinear ? 1 : 0);
    return [...this.cards.values()]
      .filter(
        (c) =>
          inScope(c, scope) &&
          (c.source ?? "linear") === sourceId &&
          (isPastTodo(c) || isAdopted(c) || hasFreshPending(c, now)) &&
          !returnedIds.has(c.issueId),
      )
      .sort(
        (a, b) => tier(a) - tier(b) || b.updatedAt.localeCompare(a.updatedAt),
      )
      .slice(0, limit)
      .map((c) => c.issueId);
  }

  /**
   * Synchronous read of a single card. Returns the live Map entry.
   *
   * @remarks Callers must NOT mutate it. An id that is no card id resolves through the redirect
   * index, so an old identifier of a moved card still finds it. The caller must act on the
   * returned `card.id`.
   */
  getCard(id: string): Card | undefined {
    const card = this.cards.get(id);
    if (card) return card;
    const target = this.aliases.get(id);
    return target === undefined ? undefined : this.cards.get(target);
  }

  /**
   * Live, unredacted members of a group card, read from the full in-memory set (not the windowed wire snapshot).
   *
   * @remarks Callers must redact each entry before it leaves the process.
   */
  membersOf(groupId: string): Card[] {
    return [...this.cards.values()].filter((c) => c.groupId === groupId);
  }

  getWorkspaceFolders(board: BoardKey): {
    folders: string[];
    lastUsed: string | null;
  } {
    if (board === DEFAULT_BOARD_KEY) {
      return { folders: this.workspaceFolders, lastUsed: this.lastUsedFolder };
    }
    const row = this.boards.get(board);
    return {
      folders: row?.repositories.map((r) => r.path) ?? [],
      lastUsed: row?.lastUsedFolder ?? null,
    };
  }

  /** Case-insensitive substring search over every card's identifier/title. See docs/adr/card-search-results.md. */
  searchCards(
    board: BoardKey,
    query: string,
    limit: number,
  ): { results: CardSearchResult[]; total: number } {
    const q = query.toLowerCase();
    const matches = [...this.cards.values()].filter(
      (c) =>
        boardOf(c) === board &&
        c.groupId == null &&
        (c.identifier.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          (c.formerIdentifiers ?? []).some((id) =>
            id.toLowerCase().includes(q),
          )),
    );
    return {
      results: matches.slice(0, limit).map((c) => ({
        id: c.id,
        identifier: c.identifier,
        title: c.title,
        column: c.column,
      })),
      total: matches.length,
    };
  }

  listEvents(
    board: BoardKey,
    cardId: string | null,
    limit: number,
  ): ActivityEvent[] {
    return this.db.listEvents(board, cardId, limit);
  }

  listEventsSince(
    board: BoardKey,
    cardId: string | null,
    sinceId: number,
    limit: number,
  ): ActivityEvent[] {
    return this.db.listEventsSince(board, cardId, sinceId, limit);
  }

  /** Store a group card's loop progress. See docs/adr/board-writes.md. */
  setLoopProgress(
    cardId: string,
    progress: LoopProgress,
    force = false,
  ): Promise<void> {
    const card = this.cards.get(cardId);
    if (card === undefined) return Promise.resolve();
    const stable = (p: LoopProgress | undefined) =>
      JSON.stringify(p === undefined ? null : { ...p, readAt: "" });
    if (!force && stable(card.loopProgress) === stable(progress))
      return Promise.resolve();
    return this.enqueue(() => {
      const current = this.cards.get(cardId);
      if (current) current.loopProgress = progress;
      return [];
    });
  }

  /** A standalone stream owner can start before the board snapshot loads. */
  messageQueue(): BoardDb["queue"] {
    this.queueDb ??= openBoardDb();
    return this.queueDb.queue;
  }

  /** Append one orchestration event. See docs/adr/board-writes.md. */
  appendOrchestrationEvent(
    e: Omit<OrchestrationEvent, "id">,
  ): OrchestrationEvent {
    let id: number;
    try {
      id = this.db.appendOrchestrationEvent(e);
    } catch (err) {
      console.error("[store] orchestration event append failed:", err);
      throw err;
    }
    const event: OrchestrationEvent = { ...e, id };
    this.emit("orchestration", event);
    return event;
  }

  listOrchestrationEvents(
    board: BoardKey,
    sinceId: number,
    limit: number,
  ): OrchestrationEvent[] {
    return this.db.listOrchestrationEvents(board, sinceId, limit);
  }

  listLatestOrchestrationEvents(
    board: BoardKey,
    limit: number,
  ): OrchestrationEvent[] {
    return this.db.listLatestOrchestrationEvents(board, limit);
  }

  /** Upsert a push subscription row. See docs/adr/push-subscriptions.md. */
  addPushSubscription(sub: PushSubscriptionRow): boolean {
    return this.db.addPushSubscription(sub);
  }

  /** Remove a push subscription row by endpoint. See docs/adr/push-subscriptions.md. */
  removePushSubscription(endpoint: string): boolean {
    return this.db.removePushSubscription(endpoint);
  }

  /** List all push subscription rows. See docs/adr/push-subscriptions.md. */
  listPushSubscriptions(): PushSubscriptionRow[] {
    return this.db.listPushSubscriptions();
  }

  listChats(): ChatRow[] {
    return this.db.listChats();
  }

  getChat(id: string): ChatRow | undefined {
    return this.db.getChat(id);
  }

  /** Write one chat row. See docs/adr/board-writes.md. */
  putChat(row: ChatRow): Promise<void> {
    this.queue = this.queue
      .then(() => this.db.putChat(row))
      .catch((err: unknown) => {
        console.error("[store] chat write failed:", err);
      });
    return this.queue;
  }

  /** Delete one chat row. See docs/adr/board-writes.md. */
  deleteChat(id: string): Promise<void> {
    const done = this.queue.then(() => this.db.deleteChat(id));
    this.queue = done.catch((err: unknown) => {
      console.error("[store] chat delete failed:", err);
    });
    return done;
  }

  /**
   * Mark or clear a queued Linear state push for a card.
   *
   * @remarks A poll keeps the card meanwhile.
   */
  setPushing(id: string, pushing: boolean): void {
    if (pushing) this.pushesInFlight.add(id);
    else this.pushesInFlight.delete(id);
  }

  isStarting(id: string): boolean {
    return this.inFlightStarts.has(id);
  }

  /**
   * Mark a start saga as in flight.
   *
   * @remarks MUST be called synchronously (no await between the isStarting check and this) so a
   * concurrent poll can never see the card as removable before the marker is set.
   */
  beginStart(id: string): void {
    this.inFlightStarts.add(id);
  }

  endStart(id: string): void {
    this.inFlightStarts.delete(id);
  }

  /** Is a `cleanupWorkspace` teardown currently in flight for this card? See docs/adr/cleanup-outcomes.md. */
  isCleaningUp(id: string): boolean {
    return this.inFlightCleanups.has(id);
  }

  /**
   * Mark a cleanup teardown as in flight.
   *
   * @remarks MUST be called synchronously (no await between the `isCleaningUp` check and this)
   * so a concurrent dispatcher can never see the card as cleanable before the marker is set.
   */
  beginCleanup(id: string): void {
    this.inFlightCleanups.add(id);
    this.emit("change");
  }

  /** Clear the in-flight marker when a cleanup dispatch settles. See docs/adr/cleanup-outcomes.md. */
  endCleanup(id: string): void {
    if (this.inFlightCleanups.delete(id)) this.emit("change");
  }

  isSyncing(id: string): boolean {
    return this.inFlightSyncs.has(id);
  }

  /**
   * Mark a sync as in flight.
   *
   * @remarks MUST be called synchronously (no await between the isSyncing check and this) so a
   * concurrent request for the SAME card can never race past the guard.
   */
  beginSync(id: string): void {
    this.inFlightSyncs.add(id);
  }

  endSync(id: string): void {
    this.inFlightSyncs.delete(id);
  }

  setProvisioning(
    id: string,
    step: string,
    intent?: Card["provisioningIntent"],
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) {
        card.provisioningStep = step;
        card.provisioningIntent = intent;
        card.startError = null;
      }
      return [];
    });
  }

  /** Persist the extra-direction text captured at Start. See docs/adr/start-intent.md. */
  setExtraDirection(id: string, text: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.extraDirection = text;
      return [];
    });
  }

  /** Persist the start intent. See docs/adr/start-intent.md. */
  setStartIntent(
    id: string,
    intent: NonNullable<Card["startIntent"]>,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.startIntent = intent;
      return [];
    });
  }

  /**
   * Dismiss or restore a Linear Inbox card, stamping the dismissal time inside the queue.
   *
   * @remarks Setting checks the column inside the queue so a concurrent start cannot stamp a
   * card that already left the Inbox. Clearing is allowed in any column.
   */
  setInboxDismissed(
    id: string,
    dismissed: boolean,
  ): Promise<"ok" | "unknown" | "not-in-inbox"> {
    let outcome: "ok" | "unknown" | "not-in-inbox" = "unknown";
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      if (!dismissed) {
        delete card.inboxDismissedAt;
      } else if (card.column !== "inbox") {
        outcome = "not-in-inbox";
        return [];
      } else {
        card.inboxDismissedAt = new Date().toISOString();
      }
      outcome = "ok";
      return [];
    }).then(() => outcome);
  }

  /**
   * Register a workspace folder.
   *
   * @remarks The modal treats "add an existing folder" as merely selecting it, so a duplicate
   * must not grow the list or emit a spurious change.
   */
  addWorkspaceFolder(board: BoardKey, path: string): Promise<void> {
    return this.enqueue(() => {
      if (board === DEFAULT_BOARD_KEY) {
        if (!this.workspaceFolders.includes(path)) {
          this.workspaceFolders.push(path);
        }
        return [];
      }
      const row = this.boards.get(board);
      if (row && !row.repositories.some((r) => r.path === path)) {
        row.repositories.push({
          path,
          baseBranch: null,
          checkCommand: DEFAULT_CHECK_COMMAND,
        });
      }
      return [];
    });
  }

  removeWorkspaceFolder(board: BoardKey, path: string): Promise<void> {
    return this.enqueue(() => {
      if (board === DEFAULT_BOARD_KEY) {
        this.workspaceFolders = this.workspaceFolders.filter((f) => f !== path);
        if (this.lastUsedFolder === path) {
          this.lastUsedFolder = this.workspaceFolders[0] ?? null;
        }
        return [];
      }
      const row = this.boards.get(board);
      if (!row) return [];
      row.repositories = row.repositories.filter((r) => r.path !== path);
      if (row.lastUsedFolder === path) {
        row.lastUsedFolder = row.repositories[0]?.path ?? null;
      }
      return [];
    });
  }

  /**
   * Remember the folder of a SUCCESSFUL start.
   *
   * @remarks Called only on a completed start, so an abandoned modal never changes the default.
   */
  setLastUsedFolder(board: BoardKey, path: string): Promise<void> {
    return this.enqueue(() => {
      if (board === DEFAULT_BOARD_KEY) {
        this.lastUsedFolder = path;
        return [];
      }
      const row = this.boards.get(board);
      if (row) row.lastUsedFolder = path;
      return [];
    });
  }

  /** Attach the chosen workspace BEFORE the saga runs. See docs/adr/start-intent.md. */
  setCardWorkspace(
    id: string,
    workspace: { folder: string; repos: { path: string; base: string }[] },
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) this.setActiveSession(card, { workspace });
      return [];
    });
  }

  setStatusReason(
    id: string,
    reason: string | null,
    expected?: string | null,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (
        card &&
        (expected === undefined || (card.statusReason ?? null) === expected)
      )
        card.statusReason = reason ?? undefined;
      return [];
    });
  }

  setSyncing(id: string, syncing: boolean): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.syncing = syncing;
      return [];
    });
  }

  /**
   * Mint the hook channel's credential at session launch: stamp the TARGET session's `hookToken`
   * (and `card.hookToken` too, when that target is the card's active session). Written BEFORE the
   * session spawns (`steps.ts#startClaude` / `resume-session.ts#resumeSession`'s hooks-capable
   * branches, immediately before `newSession`) so a hook POST arriving as early as the kickoff
   * paste already authenticates. SECURITY: the token value is never logged. No-op if the id is
   * unknown.
   * @remarks (`WR-05`) This mutator deliberately does NOT stamp `card.hookRoutedAt`. The latch is
   * EVIDENCE that hook events actually arrive, never a PREDICTION derived from a `claude --version`
   * parse: the capability check says nothing about whether the hook script's `curl` exists on the
   * spawned session's PATH, and that script exits 0 on failure by design so the transport can fail
   * completely and silently. Stamping the latch here would close the watcher's `auto` gate for such
   * a session and leave it with ZERO status channels — no marker scan, no flip-back, no activity
   * dot — permanently. Arbitration must always fail toward HAVING a channel: `markHookRouted`, on
   * the first authenticated event, is the only place the latch may be written.
   * @remarks (Phase 91) Returns the id of the session the token landed on, resolved AFTER
   * `setActiveSession` runs, since that is what mints the session record when the card has none.
   * This is what lets the mint/register call sites close the token-before-session sequencing
   * hazard structurally: `registerHookToken` can only ever be called with a session id this method
   * has already proven exists.
   * @remarks (`WR-03`) "Proven" is a membership check, not an assumption about the active pointer.
   * `setActiveSession` has a refuse-to-project branch — a card holding flat session state that
   * resolves to no record — and on that branch nothing is persisted while `card.activeSessionId`
   * keeps naming a session that does not exist. Returning it regardless would report success for a
   * launch whose token authenticates nothing (`registerHookToken` refuses the orphan) AND skip the
   * hook-silent branch's `clearHookChannel()` reset, so the documented safe degradation would not
   * happen for the one card shape it was written for. `undefined` therefore means EITHER an unknown
   * card id OR an explicit or active pointer that names no record.
   * @remarks (Phase 96 finding F-96-A) `sessionId`, optional and defaulting to
   * `card.activeSessionId`, is required for a `newSession:true` launch: `reserveNewSession` mints
   * the new session WITHOUT promoting it active (`D-NOPROMOTE-ON-RESERVE`), so before this fix the
   * implicit default resolved to the card's CURRENT active session and minted the launching
   * session's own credential onto the WRONG, already-live session — leaving the new session's hook
   * channel unauthenticated until an unrelated mutation happened to repair it.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  mintHookChannel(
    id: string,
    token: string,
    sessionId?: string,
  ): Promise<string | undefined> {
    let minted: string | undefined;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) {
        minted = this.setActiveSession(card, { hookToken: token }, sessionId);
      }
      return [];
    }).then(() => minted);
  }

  /**
   * Record that hook traffic named Claude conversation `sid` in a session: appends a
   * `claudeSessions` node for a new id or bumps a known node's `lastActiveAt`, then re-derives the
   * session's `claudeSessionId` mirror from the newest non-missing node.
   *
   * @remarks Peeks with the pure {@link touchClaudeSession} BEFORE enqueueing, because every
   * enqueue persists the whole board and broadcasts a snapshot: a throttled bump on the node that
   * is already latest returns without touching the queue at all. The queued mutator re-runs the
   * touch against live state with a fresh clock, so a call that lost the race applies nothing.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  setClaudeSessionId(
    id: string,
    sessionId: string | undefined,
    sid: string,
  ): Promise<void> {
    const peek = this.cards.get(id);
    const peekTarget = peek?.sessions?.find(
      (s) => s.id === (sessionId ?? peek.activeSessionId),
    );
    if (
      !peekTarget ||
      touchClaudeSession(
        peekTarget.claudeSessions,
        sid,
        new Date().toISOString(),
      ) === undefined
    )
      return Promise.resolve();
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const targetId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === targetId);
      if (!target) return [];
      const next = touchClaudeSession(
        target.claudeSessions,
        sid,
        new Date().toISOString(),
      );
      if (next === undefined) return [];
      target.claudeSessions = next;
      this.setActiveSession(
        card,
        { claudeSessionId: latestClaudeSession(next)?.id },
        targetId,
      );
      return [];
    });
  }

  /**
   * Record a SessionStart for Claude conversation `sid` and re-derive the session's
   * `claudeSessionId` mirror from the newest started non-missing node.
   *
   * @remarks Never throttled: a start moves the conversation to the front of the start order,
   * and it clears a missing mark because the conversation provably exists.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  startClaudeSession(
    id: string,
    sessionId: string | undefined,
    sid: string,
    at: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const targetId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === targetId);
      if (!target) return [];
      const next = startClaudeSession(target.claudeSessions, sid, at);
      target.claudeSessions = next;
      this.setActiveSession(
        card,
        { claudeSessionId: latestClaudeSession(next)?.id },
        targetId,
      );
      return [];
    });
  }

  /**
   * Stamp conversation node `sid` missing and re-derive the session's `claudeSessionId` mirror.
   *
   * @remarks Claude refused the node on `--resume`, so Resume falls back to the previous node on
   * the same branch and reaches `--continue` only when none is left; the node stays in the
   * history. A parked session must never silently select an older conversation.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  markClaudeSessionMissing(
    id: string,
    sessionId: string | undefined,
    sid: string,
    mode?: "parked",
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const targetId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === targetId);
      const node = target?.claudeSessions?.find((n) => n.id === sid);
      if (!target) return [];
      if (mode === "parked") {
        if (node) node.missingAt ??= new Date().toISOString();
        if (target.claudeSessionId === sid)
          this.setActiveSession(card, { claudeSessionId: undefined }, targetId);
        return [];
      }
      if (!node || node.missingAt != null) return [];
      node.missingAt = new Date().toISOString();
      this.setActiveSession(
        card,
        { claudeSessionId: latestClaudeSession(target.claudeSessions)?.id },
        targetId,
      );
      return [];
    });
  }

  setSessionAccount(
    id: string,
    sessionId: string,
    accountId: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.sessions?.some((s) => s.id === sessionId)) {
        this.setActiveSession(
          card,
          {
            claudeAccountId: accountId,
            claudeAccountStale: undefined,
            terminalMove: undefined,
          },
          sessionId,
        );
      }
      return [];
    });
  }

  clearCodexStopPending(id: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const session = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (session) delete session.codexStopPending;
      return [];
    });
  }

  /** A threadless session can change providers once its previous process group is gone. */
  releaseCodexSession(id: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (!card || session?.provider !== "codex" || session.claudeSessionId)
        return [];
      this.setActiveSession(
        card,
        {
          provider: DEFAULT_PROVIDER_ID,
          runtime: undefined,
          agentLabel: undefined,
          codexStopPending: undefined,
          state: undefined,
          stateSince: undefined,
          stateReason: undefined,
        },
        sessionId,
      );
      return [];
    });
  }

  prepareCodexSession(
    id: string,
    sessionId: string,
  ): Promise<Session | undefined> {
    let previous: Session | undefined;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (!card || !session) return [];
      previous = { ...session };
      this.clearHookToken(card, sessionId);
      this.setActiveSession(
        card,
        {
          provider: "codex",
          codexStopPending: undefined,
          runtime: "stream",
          agentLabel: "Codex",
          claudeAccountStale: undefined,
          terminalMove: undefined,
          transcriptPath: undefined,
          claudeAccountId: undefined,
          pendingClaudeAccountId: undefined,
          accountPinned: undefined,
          ...(session.provider !== "codex" && {
            modelChoice: undefined,
            launchModel: undefined,
          }),
        },
        sessionId,
      );
      if (session.state === "stopped") writeSessionState(session, "idle");
      return [];
    }).then(() => previous);
  }

  /** A created thread belongs to Codex even when its kickoff could not be sent. */
  rollbackCodexSession(
    id: string,
    previous: Session,
    stopPending: boolean,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === previous.id);
      if (!card || session?.provider !== "codex") return [];
      if (stopPending || session.claudeSessionId) {
        session.codexStopPending = stopPending || undefined;
        this.loseSession(card, session.id);
        writeSessionState(session, "stopped");
        session.stateSince = new Date().toISOString();
        delete session.stateReason;
      } else {
        this.setActiveSession(
          card,
          {
            provider: previous.provider,
            runtime: previous.runtime,
            agentLabel: previous.agentLabel,
            claudeAccountStale: previous.claudeAccountStale,
            terminalMove: previous.terminalMove,
            transcriptPath: previous.transcriptPath,
            claudeAccountId: previous.claudeAccountId,
            pendingClaudeAccountId: previous.pendingClaudeAccountId,
            accountPinned: previous.accountPinned,
            modelChoice: previous.modelChoice,
            launchModel: previous.launchModel,
            hookToken: previous.hookToken,
            state: previous.state,
            stateSince: previous.stateSince,
            stateReason: previous.stateReason,
            turnStartedAt: previous.turnStartedAt,
          },
          session.id,
        );
        session.hookRoutedAt = previous.hookRoutedAt;
        if (session.id === card.activeSessionId)
          card.hookRoutedAt = previous.hookRoutedAt;
      }
      return [];
    });
  }

  setSessionRuntime(
    id: string,
    sessionId: string,
    runtime: SessionRuntime | undefined,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.sessions?.some((s) => s.id === sessionId)) {
        this.setActiveSession(card, { runtime }, sessionId);
      }
      return [];
    });
  }

  /**
   * Keep the selected session when its terminal ends.
   *
   * @remarks A stream remains live. A stopped terminal keeps the conversation for the next message.
   */
  detachSessionTerminal(
    id: string,
    sessionId: string,
    stoppedTerminal?: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (!card || !session) return [];
      if (stoppedTerminal !== undefined) {
        if (
          session.runtime === "stream" ||
          session.tmuxSession !== stoppedTerminal
        )
          return [];
        writeSessionState(session, "released");
        session.stateSince = new Date().toISOString();
        delete session.stateReason;
        this.clearHookToken(card, sessionId);
      }
      if (session.runtime === "stream" || stoppedTerminal !== undefined) {
        this.setActiveSession(
          card,
          {
            tmuxSession: undefined,
            ttydPort: undefined,
            ...(session.viewSession && { viewSession: undefined }),
          },
          sessionId,
        );
      }
      return [];
    });
  }

  markAccountStale(id: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.sessions?.some((s) => s.id === sessionId)) {
        this.setActiveSession(card, { claudeAccountStale: true }, sessionId);
      }
      return [];
    });
  }

  setTerminalMove(
    id: string,
    sessionId: string,
    terminalMove: Session["terminalMove"],
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.sessions?.some((s) => s.id === sessionId)) {
        this.setActiveSession(
          card,
          {
            terminalMove,
            ...(terminalMove && { pendingClaudeAccountId: undefined }),
          },
          sessionId,
        );
      }
      return [];
    });
  }

  setPendingAccount(
    id: string,
    sessionId: string,
    accountId: string | undefined,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const target = card?.sessions?.find((s) => s.id === sessionId);
      if (card && target) {
        if (
          accountId &&
          target.terminalMove &&
          target.terminalMove.phase !== "available"
        )
          return [];
        this.setActiveSession(
          card,
          {
            pendingClaudeAccountId: accountId,
            ...(accountId && { terminalMove: undefined }),
          },
          sessionId,
        );
      }
      return [];
    });
  }

  /**
   * Pin or unpin a session so automatic account moves leave it on its account.
   *
   * @remarks A pin also drops the session's queued move, so a move queued before the pin never
   * runs. `keepPending` keeps it, for a pin that comes with a user's own move, whose queued
   * target is the user's choice too.
   */
  setAccountPinned(
    id: string,
    sessionId: string,
    pinned: boolean,
    opts: { keepPending?: boolean } = {},
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.sessions?.some((s) => s.id === sessionId)) {
        this.setActiveSession(
          card,
          !pinned
            ? { accountPinned: undefined }
            : opts.keepPending === true
              ? { accountPinned: true }
              : { accountPinned: true, pendingClaudeAccountId: undefined },
          sessionId,
        );
      }
      return [];
    });
  }

  clearPendingAccountsFor(accountId: string): Promise<void> {
    return this.enqueue(() => {
      for (const card of this.cards.values()) {
        for (const session of card.sessions ?? []) {
          if (session.pendingClaudeAccountId === accountId) {
            this.setActiveSession(
              card,
              { pendingClaudeAccountId: undefined },
              session.id,
            );
          }
        }
      }
      return [];
    });
  }

  /**
   * Clear every queued move that targets an account other than `accountId`.
   *
   * @remarks `keepPinned` leaves the queued move of a pinned session, for a switch that applies to
   * new sessions only.
   */
  clearPendingAccountsExcept(
    accountId: string,
    opts: {
      keepPinned?: boolean;
      keepSession?: (session: Session) => boolean;
    } = {},
  ): Promise<void> {
    return this.enqueue(() => {
      for (const card of this.cards.values()) {
        for (const session of card.sessions ?? []) {
          const pending = session.pendingClaudeAccountId;
          if (
            pending !== undefined &&
            pending !== accountId &&
            !(opts.keepPinned === true && session.accountPinned === true) &&
            !opts.keepSession?.(session)
          ) {
            this.setActiveSession(
              card,
              { pendingClaudeAccountId: undefined },
              session.id,
            );
          }
        }
      }
      return [];
    });
  }

  /**
   * Record the ISO timestamp of the last observed ⏺-view divergence.
   *
   * @remarks This is a SEPARATE logical event from a column move. It does NOT touch `column`, so
   * it may legitimately fire in the same tick as an applyMarker/flipBack move (two independent
   * SSE frames). Do not coalesce it into the marker decision.
   */
  setOutputChanged(id: string, iso: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.outputChangedAt = iso;
      return [];
    });
  }

  /**
   * Record the PR(s) detected for a session's branch this tick, ONLY if the card owns a session
   * record named `session` (or, absent one, still flatly names it — the `sessionsWithTmux` synthetic
   * pair). Writes {@link Session.prs} on the RESOLVED record always, and mirrors onto `card.prs`
   * only when that record is the card's active session (`ARTIFACT-01`) — a probe result for a
   * non-active sibling can therefore never clobber the active session's own badge. Collapses an
   * empty result to `undefined` rather than `[]` so a deleted/merged-away-then-gone PR clears the
   * field in the same write a fresh detection would use. The session guard runs INSIDE the
   * mutation queue (setTtydPortIfSession precedent) because a detection tick holds its result for
   * up to the 8s `gh` timeout: a Done-drag cleanup enqueued during that window must win, or this
   * write would resurrect a stale badge on an already-torn-down session. No-op if the id is
   * unknown or no session (record or flat mirror) resolves.
   * @see docs/ARCHITECTURE.md#single-writer-store
   */
  setPrsIfSession(id: string, session: string, prs: PrInfo[]): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const value = prs.length > 0 ? prs : undefined;
      const target = card.sessions?.find((s) => s.tmuxSession === session);
      if (target) {
        target.prs = value;
        if (target.id === card.activeSessionId) card.prs = value;
      } else if (card.tmuxSession === session) {
        card.prs = value;
      }
      return [];
    });
  }

  /** Write the status-line meters onto the session record. See docs/adr/board-writes.md. */
  setSessionMetersIfSession(
    id: string,
    tmuxSession: string,
    meters: SessionMeters,
  ): Promise<boolean> {
    const owns = () =>
      this.cards.get(id)?.sessions?.find((s) => s.tmuxSession === tmuxSession);
    if (!owns()) return Promise.resolve(false);
    let written = false;
    return this.enqueue(() => {
      const target = owns();
      if (!target) return [];
      target.contextPercent = meters.contextPercent;
      target.model = meters.model;
      target.cost = meters.cost;
      target.usage = meters.usage;
      target.metersAt = new Date().toISOString();
      written = true;
      return [];
    }).then(() => written);
  }

  /** A result can report the window without reporting a cost. */
  setSessionContextMax(
    id: string,
    sessionId: string,
    contextMax: number,
  ): Promise<void> {
    return this.enqueue(() => {
      const session = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (session) session.contextMax = contextMax;
      return [];
    });
  }

  /** Add one turn's cost to a session's cost meter. See docs/adr/board-writes.md. */
  addSessionCost(
    id: string,
    sessionId: string,
    delta: number,
    contextMax?: number,
  ): Promise<void> {
    return this.enqueue(() => {
      const target = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (!target) return [];
      if (contextMax !== undefined) target.contextMax = contextMax;
      if (!Number.isFinite(delta) || delta <= 0) return [];
      target.cost = (target.cost ?? 0) + delta;
      target.metersAt = new Date().toISOString();
      return [];
    });
  }

  /**
   * Merge a model or effort choice into one session record.
   *
   * @remarks Resolves false for an unknown card or session before the queue, like
   * `setSessionStateIfSession`. A field the choice leaves out keeps its stored value.
   */
  setSessionModelChoice(
    id: string,
    sessionId: string,
    choice: NonNullable<Session["modelChoice"]>,
  ): Promise<boolean> {
    const owns = () =>
      this.cards.get(id)?.sessions?.find((s) => s.id === sessionId);
    if (!owns()) return Promise.resolve(false);
    let written = false;
    return this.enqueue(() => {
      const target = owns();
      if (!target) return [];
      target.modelChoice = { ...target.modelChoice, ...choice };
      written = true;
      return [];
    }).then(() => written);
  }

  /**
   * Replace the model and effort one session record launched with.
   *
   * @remarks Each launch replaces the whole value, so a flag a later launch drops does not stay.
   */
  setSessionLaunchModel(
    id: string,
    sessionId: string,
    launched: NonNullable<Session["launchModel"]>,
  ): Promise<boolean> {
    const owns = () =>
      this.cards.get(id)?.sessions?.find((s) => s.id === sessionId);
    if (!owns()) return Promise.resolve(false);
    let written = false;
    return this.enqueue(() => {
      const target = owns();
      if (!target) return [];
      target.launchModel = launched;
      written = true;
      return [];
    }).then(() => written);
  }

  setSessionLaunchVersion(
    id: string,
    sessionId: string,
    version: string,
    agentLabel?: string,
  ): Promise<boolean> {
    let written = false;
    return this.enqueue(() => {
      const session = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (session) {
        session.launchVersion = version;
        if (agentLabel) session.agentLabel = agentLabel;
        written = true;
      }
      return [];
    }).then(() => written);
  }

  /** Write the supervisor state onto one session record. See docs/adr/board-writes.md. */
  setSessionStateIfSession(
    id: string,
    sessionId: string,
    state: SupervisorState,
    reason?: SupervisorStateReason,
  ): Promise<boolean> {
    const owns = () =>
      this.cards.get(id)?.sessions?.find((s) => s.id === sessionId);
    if (!owns()) return Promise.resolve(false);
    let written = false;
    return this.enqueue(() => {
      const target = owns();
      if (!target) return [];
      if (target.state === "stopped" && target.tmuxSession == null) return [];
      writeSessionState(target, state);
      target.stateSince = new Date().toISOString();
      if (reason === undefined) delete target.stateReason;
      else target.stateReason = reason;
      written = true;
      return [];
    }).then(() => written);
  }

  setTranscriptPath(
    id: string,
    sessionId: string,
    transcriptPath: string,
  ): Promise<void> {
    const find = () =>
      this.cards.get(id)?.sessions?.find((s) => s.id === sessionId);
    const peek = find();
    if (!peek || peek.transcriptPath === transcriptPath)
      return Promise.resolve();
    return this.enqueue(() => {
      const target = find();
      if (target) target.transcriptPath = transcriptPath;
      return [];
    });
  }

  /** Record this tick's PR-probe failure category. See docs/adr/board-writes.md. */
  setPrsUnknownIfSession(
    id: string,
    session: string,
    unknown: ProbeUnknown | null,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const value = unknown ?? undefined;
      const target = card.sessions?.find((s) => s.tmuxSession === session);
      if (target) {
        target.prsUnknown = value;
        if (target.id === card.activeSessionId) card.prsUnknown = value;
      } else if (card.tmuxSession === session) {
        card.prsUnknown = value;
      }
      return [];
    });
  }

  /**
   * Latch the session as hook-routed for channel selection: the ISO timestamp of its first
   * authenticated hook event. Write-once per session by service-side guard — the store stays
   * policy-free (no throttling, no read-before-write here). Mirrors setOutputChanged: a
   * single-field enqueue. Cleared only via the clearHookToken chokepoint. Refuses to stamp a
   * card that holds no hookToken, so the latch always implies a live token even when the
   * service's read-outside-queue guard raced a queued session-clearing mutation — a latch
   * without a token would demote pane scanning for a session with no hook traffic. No-op if
   * the id is unknown.
   * @remarks (`WR-05`) This is the ONLY site allowed to stamp the latch, and it runs only once a
   * hook POST has authenticated — so the latch means "this session's hook transport demonstrably
   * works", never "the installed CLI's version is high enough". A hooks-capable session whose
   * events never arrive therefore keeps full pane routing instead of going dark, which is the
   * ordering the `auto` channel must always preserve: a brief overlap where both channels are live
   * is cosmetic (both converge on `applyMarker`/`flipBack` behind `lastMarker` dedup and the
   * single-writer queue), whereas zero live channels is a card frozen forever.
   * @remarks `sessionId` (Phase 91) is the RESOLVED session record's own id, required and
   * defaulting to `card.activeSessionId` when the caller passes `undefined`. The refuse-without-
   * token guard and the latch write both target THAT session's own `hookToken`/`hookRoutedAt`,
   * never the card's flat mirror — mirrored to `card.hookRoutedAt` only when the target IS the
   * active session, so the flat field stays a truthful projection exactly like the six fenced
   * ones (never routed through `setActiveSession`'s patch — {@link Session.hookRoutedAt} is
   * deliberately unfenced and the six-field re-derivation would clobber a sibling's value).
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  markHookRouted(
    id: string,
    sessionId: string | undefined,
    iso: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const targetId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === targetId);
      if (!target?.hookToken) return [];
      target.hookRoutedAt = iso;
      if (targetId === card.activeSessionId) card.hookRoutedAt = iso;
      return [];
    });
  }

  /**
   * Reset a card's hook-channel state (token + hookRoutedAt latch) through the clearHookToken
   * chokepoint, as one queued mutation. Called by the hook-silent launch branches of
   * startClaude/resumeSession BEFORE spawning, so a relaunch that skips injection (CLI
   * downgraded below the hooks floor, hooks disabled) can never inherit a stale persisted
   * latch — without this, `auto` would demote pane scanning for a session that produces no
   * hook traffic, and the next boot reconcile would re-register a token no live process
   * carries. No-op if the id is unknown.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  clearHookChannel(id: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) this.clearHookToken(card);
      return [];
    });
  }

  setStartWarning(id: string, warning: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.startWarning = warning;
      return [];
    });
  }

  /** Record a structured start failure. See docs/adr/start-intent.md. */
  setStartError(id: string, e: StartError): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      card.startError = e;
      card.provisioningStep = null;
      delete card.provisioningIntent;
      return [this.event("session_failed", { cardId: id, reason: e.step })];
    });
  }

  /** Idempotent reattach to a live `dsp-<id>` session. See docs/adr/session-fields.md. */
  attachExistingSession(
    id: string,
    sessionId: string | undefined,
    s: SessionFields,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((sess) => sess.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: attach target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      const prev = card.column;
      this.setActiveSession(
        card,
        {
          workspacePath: s.workspacePath,
          tmuxSession: s.tmuxSession,
          ttydPort: s.ttydPort,
          branch: s.branch,
        },
        sessionId,
        false,
      );
      if (card.activeSessionId === resolvedId) card.branch = s.branch;
      card.column = "in_progress";
      this.mirrorMemberColumn(card, "in_progress");
      card.statusReason = "Already running, reattached";
      card.provisioningStep = null;
      delete card.provisioningIntent;
      card.startError = null;
      card.sessionLost = false;
      card.resumeError = null;
      return [
        this.event("session_start", {
          cardId: id,
          fromCol: prev,
          toCol: "in_progress",
          reason: "reattached",
        }),
      ];
    });
  }

  setCodexView(
    id: string,
    sessionId: string,
    name: string,
    port: number,
  ): Promise<boolean> {
    let recorded = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (
        card &&
        card.activeSessionId === sessionId &&
        session?.provider === "codex" &&
        session.runtime === "stream" &&
        session.claudeSessionId &&
        isLiveAgentSession(card, session) &&
        !this.isCleaningUp(id)
      ) {
        this.setActiveSession(
          card,
          { viewSession: name, ttydPort: port },
          sessionId,
        );
        card.terminalError = null;
        recorded = true;
      }
      return [];
    }).then(() => recorded);
  }

  /**
   * Record the ttyd port ONLY if the card still names `session` as its tmux session, and report
   * whether it recorded. The condition runs INSIDE the mutation queue (applyMarker/flipBack
   * precedent) so a markSessionLost that is enqueued ahead of this call is applied first and
   * reliably suppresses the write — a synchronous pre-check on the live Map cannot guarantee
   * that (WR-04). SECURITY: never logs card contents.
   * @see docs/ARCHITECTURE.md#single-writer-store
   */
  setTtydPortIfSession(
    id: string,
    session: string,
    port: number,
  ): Promise<boolean> {
    let recorded = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card && card.tmuxSession === session) {
        this.setActiveSession(card, { ttydPort: port });
        card.terminalError = null;
        recorded = true;
      }
      return [];
    }).then(() => recorded);
  }

  /** Reconcile a tracked ttyd exit. See docs/adr/ttyd-ownership.md. */
  recordTtydExit(session: string, e: TerminalError): Promise<void> {
    return this.enqueue(() => {
      for (const card of this.cards.values()) {
        const target = card.sessions?.find(
          (s) => s.tmuxSession === session || s.viewSession === session,
        );
        if (!target) continue;
        this.setActiveSession(card, { ttydPort: undefined }, target.id);
        if (target.id === card.activeSessionId) card.terminalError = e;
        break;
      }
      return [];
    });
  }

  /** Clear a session's persisted `ttydPort` after a boot-time adoption attempt declined to adopt it. See docs/adr/ttyd-ownership.md. */
  clearStaleTtydPort(id: string, sessionId: string | undefined): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) this.setActiveSession(card, { ttydPort: undefined }, sessionId);
      return [];
    });
  }

  /** Mark ONE session lost. See docs/adr/session-fields.md. */
  markSessionLost(id: string, sessionId: string | undefined): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const mark = card.paused;
      const wasTransition = this.loseSession(card, sessionId);
      const released = mark != null && card.paused == null;
      const pausedPids = released ? mark.pids : undefined;
      const pausedAt = released ? mark.at : undefined;
      return wasTransition || released
        ? [
            this.event("session_lost", {
              cardId: id,
              fromCol: card.column,
              toCol: card.column,
              source: "watcher",
              ...(pausedPids?.length ? { pausedPids, pausedAt } : {}),
            }),
          ]
        : [];
    });
  }

  /**
   * Mark one live session of a Done card stopped on purpose.
   *
   * @remarks The Done check and the mark are one queued step, so a card that left Done, or a
   * session whose tmux name changed, is refused and the caller must not kill it. Emits no
   * `session_lost`, so the supervisor does not resume it, and keeps `cleanupDueAt` and the
   * workspace.
   */
  markSessionStopped(
    id: string,
    sessionId: string,
    tmuxSession?: string,
  ): Promise<boolean> {
    let marked = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const target = card?.sessions?.find((s) => s.id === sessionId);
      if (
        card?.column !== "done" ||
        (!target?.tmuxSession && target?.runtime !== "stream") ||
        (tmuxSession !== undefined && target.tmuxSession !== tmuxSession)
      )
        return [];
      this.loseSession(card, sessionId);
      writeSessionState(target, "stopped");
      delete target.codexStopPending;
      target.stateSince = new Date().toISOString();
      delete target.stateReason;
      marked = true;
      return [];
    }).then(() => marked);
  }

  /**
   * Bring a lost or stopped stream session back as the card's live session.
   *
   * @remarks A stream session has no tmux name to attach, so {@link resumeSession} does not fit.
   * The next message starts the process lazily with `--resume`. No-op unless the session runs on
   * the stream runtime.
   */
  reviveStreamSession(id: string, sessionId: string): Promise<boolean> {
    let revived = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const target = card?.sessions?.find((s) => s.id === sessionId);
      if (!card || target?.runtime !== "stream") return [];
      this.setActiveSession(card, {}, sessionId, true);
      if (target.state === "stopped") {
        writeSessionState(target, "idle");
        target.stateSince = new Date().toISOString();
        delete target.stateReason;
      }
      card.sessionLost = false;
      card.resumeError = null;
      revived = true;
      return [];
    }).then(() => revived);
  }

  getDoneStopApplied(): boolean {
    return this.doneStopApplied;
  }

  setDoneStopApplied(): Promise<void> {
    return this.enqueue(() => {
      this.doneStopApplied = true;
      return [];
    });
  }

  private loseSession(card: Card, sessionId: string | undefined): boolean {
    const wasAlreadyLost = card.sessionLost === true;
    const targetId = sessionId ?? card.activeSessionId;
    const target = card.sessions?.find((s) => s.id === targetId);
    const resolvedTargetId = target ? targetId : undefined;
    this.setActiveSession(
      card,
      { tmuxSession: undefined, ttydPort: undefined },
      resolvedTargetId,
    );
    this.clearHookToken(card, resolvedTargetId);
    if (target) {
      target.lastMarker = undefined;
      delete target.turnStartedAt;
    }
    if (targetId === card.activeSessionId) card.lastMarker = undefined;
    if (target && target.id === card.paused?.sessionId) card.paused = null;
    if (target && targetId === card.activeSessionId) {
      const promoted = (card.sessions ?? [])
        .filter((s) => s.id !== target.id && sessionAlive(s))
        .sort((a, b) =>
          a.updatedAt === b.updatedAt
            ? a.id.localeCompare(b.id)
            : b.updatedAt.localeCompare(a.updatedAt),
        )[0];
      if (promoted) this.setActiveSession(card, {}, promoted.id, true);
    }
    const sessions = card.sessions ?? [];
    const derivedLost =
      sessions.length === 0 ||
      sessions.every((s) => s.id === target?.id || !sessionAlive(s));
    card.sessionLost = derivedLost;
    if (derivedLost) {
      card.paused = null;
      card.terminalError = null;
      card.prs = undefined;
      card.prsUnknown = undefined;
    }
    return derivedLost && !wasAlreadyLost;
  }

  /**
   * Unwind a group: every session is cleared through {@link loseSession}, the group
   * card leaves the live map into the `archive` table as a whole snapshot, and each member is
   * unlinked and sent to `destination`. Callers kill tmux/ttyd BEFORE this runs; the store only
   * records the outcome.
   * @remarks The archive row is written inside the mutator, before the card set persists without
   * the group card, so a crash between the two leaves a restorable row rather than a vanished
   * group. Emits one `group_unwound` event, never one per member.
   * @see docs/ARCHITECTURE.md#unwind-and-archive
   */
  unwindGroup(
    groupId: string,
    destination: UnwindDestination,
  ): Promise<{ ok: true; row: ArchivedGroup } | { ok: false; reason: string }> {
    let result:
      | { ok: true; row: ArchivedGroup }
      | { ok: false; reason: string } = {
      ok: false,
      reason: "unknown card id",
    };
    return this.enqueue(() => {
      const card = this.cards.get(groupId);
      if (!card) return [];
      if (card.source !== "group") {
        result = { ok: false, reason: "only a group can be unwound" };
        return [];
      }
      if (this.isStarting(card.id)) {
        result = { ok: false, reason: "a start or resume is in flight" };
        return [];
      }
      const pausedPids = card.paused?.pids;
      const pausedAt = card.paused?.at;
      for (const s of card.sessions ?? []) this.loseSession(card, s.id);
      if (!card.sessions?.length) this.loseSession(card, undefined);
      const members = this.membersOf(card.id);
      const row: ArchivedGroup = {
        id: card.id,
        identifier: card.identifier,
        title: card.title,
        archivedAt: new Date().toISOString(),
        destination,
        card: structuredClone(card),
        members: members.map((m) => ({ id: m.id, identifier: m.identifier })),
        boardKey: boardOf(card),
      };
      this.db.upsertArchive(row);
      this.removeCardRecord(card.id);
      for (const m of members) {
        m.groupId = undefined;
        m.column = destination;
        delete m.inboxDismissedAt;
        m.statusReason = undefined;
        m.updatedAt = row.archivedAt;
      }
      result = { ok: true, row };
      return [
        this.event("group_unwound", {
          cardId: card.id,
          boardKey: boardOf(card),
          fromCol: card.column,
          toCol: destination,
          reason: `${members.length} tickets`,
          ...(pausedPids?.length ? { pausedPids, pausedAt } : {}),
        }),
      ];
    }).then(() => result);
  }

  /**
   * Restore an archived group all-or-nothing: the snapshot card is re-inserted as a
   * whole object (the boot-hydration shape, so no flat session field is assigned here), every
   * member is re-linked and returned to the group's column, and the archive row is dropped.
   * @remarks Refuses, changing nothing, when {@link restoreBlocker} names a member that moved on
   * or when the group id is live again. The archive row is dropped only after the card set has
   * persisted with the group back in it, the mirror of {@link unwindGroup}'s ordering, so a crash
   * in between leaves a duplicate row rather than a vanished group. A row whose group is already
   * live (that duplicate) restores as a no-op that drops the stale row, the only exit such a row has.
   * @see docs/ARCHITECTURE.md#unwind-and-archive
   */
  restoreGroup(
    archiveId: string,
  ): Promise<
    { ok: true; card: Card } | { ok: false; status: 404 | 409; reason: string }
  > {
    let result:
      | { ok: true; card: Card }
      | { ok: false; status: 404 | 409; reason: string } = {
      ok: false,
      status: 404,
      reason: "unknown archive id",
    };
    return this.enqueue(() => {
      const row = this.db.getArchive(archiveId);
      if (!row) return [];
      if (this.isCleaningUp(archiveId)) {
        result = { ok: false, status: 409, reason: "delete in progress" };
        return [];
      }
      const live = this.cards.get(row.id);
      if (live) {
        result = { ok: true, card: live };
        return [];
      }
      const blocker = restoreBlocker(row, this.cards);
      if (blocker) {
        result = { ok: false, status: 409, reason: blocker };
        return [];
      }
      const card = structuredClone(row.card);
      dropOrchestratorFields(card);
      card.boardKey ??= row.boardKey ?? DEFAULT_BOARD_KEY;
      card.updatedAt = new Date().toISOString();
      if (
        card.column === "in_progress" &&
        !card.sessions?.some((session) => isLiveAgentSession(card, session))
      ) {
        card.column = "needs_input";
        card.columnSince = card.updatedAt;
        card.statusReason = "Restored, no agent at work";
      }
      this.cards.set(card.id, card);
      for (const m of row.members) {
        const live = this.cards.get(m.id);
        if (!live) continue;
        live.groupId = card.id;
        live.column = card.column;
        delete live.inboxDismissedAt;
        live.updatedAt = card.updatedAt;
      }
      result = { ok: true, card };
      return [
        this.event("group_restored", {
          cardId: card.id,
          fromCol: row.destination,
          toCol: card.column,
          reason: `${row.members.length} tickets`,
        }),
      ];
    }).then(() => {
      if (result.ok) this.db.deleteArchive(archiveId);
      return result;
    });
  }

  deleteArchived(archiveId: string): Promise<boolean> {
    let removed = false;
    return this.enqueue(() => {
      const boardKey = this.db.getArchive(archiveId)?.boardKey;
      removed = this.db.deleteArchive(archiveId);
      return removed
        ? [this.event("archive_deleted", { cardId: archiveId, boardKey })]
        : [];
    }).then(() => removed);
  }

  recordArchiveDeleteBlocked(archiveId: string, reason: string): Promise<void> {
    return this.enqueue(() => {
      const row = this.db.getArchive(archiveId);
      if (!row) return [];
      row.deleteBlocked = reason;
      this.db.upsertArchive(row);
      return [];
    });
  }

  /**
   * Append one account activity row.
   *
   * @remarks `cardId` is null when the event names no card.
   */
  recordAccountEvent(
    type: AccountEventType,
    reason: string,
    cardId: string | null = null,
  ): Promise<void> {
    return this.enqueue(() => [
      {
        type,
        ts: new Date().toISOString(),
        cardId,
        fromCol: null,
        toCol: null,
        reason,
        source: "accounts",
        boardKey:
          (cardId === null ? undefined : this.cards.get(cardId)?.boardKey) ??
          DEFAULT_BOARD_KEY,
      },
    ]);
  }

  recordSessionRelaunch(cardId: string, reason: string): Promise<void> {
    return this.enqueue(() => [
      this.event("session_relaunch", { cardId, reason, source: "supervisor" }),
    ]);
  }

  listArchive(board: BoardKey): ArchivedGroup[] {
    return this.db.listArchive().filter((r) => r.boardKey === board);
  }

  getArchived(archiveId: string): ArchivedGroup | undefined {
    return this.db.getArchive(archiveId);
  }

  /**
   * Archived groups whose retention window has elapsed and whose delete is not already blocked.
   *
   * @remarks `retentionDays` of 0 means never, so it yields nothing. A row whose group id is
   * live again is never due. Its worktrees belong to a card on the board.
   */
  archiveDueForDelete(
    scope: BoardScope,
    now: number,
    retentionDays: number,
  ): ArchivedGroup[] {
    if (!(retentionDays > 0)) return [];
    const windowMs = retentionDays * MS_PER_DAY;
    return this.db
      .listArchive()
      .filter(
        (r) =>
          (scope === ALL_BOARDS || r.boardKey === scope) &&
          r.deleteBlocked == null &&
          !this.cards.has(r.id) &&
          Date.parse(r.archivedAt) + windowMs <= now,
      );
  }

  /**
   * Move the active pointer to a sibling session the card already owns — a thin caller of the
   * already-sanctioned promotion path, the same `setActiveSession(card, {}, id, true)` call shape
   * `markSessionLost`'s sibling-promotion branch uses today. Refuses (named, logged, no mutation)
   * when the card or the target session id does not resolve, so an unowned or stale id can never
   * strand the active pointer. No new field is assigned directly — the projection chokepoint
   * (`setActiveSession`) remains the only writer.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  switchActiveSession(cardId: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(cardId);
      if (!card) {
        console.error(
          `[store] switch target card ${cardId} does not resolve, refusing`,
        );
        return [];
      }
      const target = card.sessions?.find((s) => s.id === sessionId);
      if (!target) {
        console.error(
          `[store] card ${cardId}: switch target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      this.setActiveSession(card, {}, sessionId, true);
      return [];
    });
  }

  /**
   * Reserve a new sibling session record for a card that already owns an active session — the
   * mint-before-the-saga-runs step `94-CONTEXT.md` locks (`D-MINT`). Mints via
   * `setActiveSession`'s `mintSibling` capability, the sanctioned `NEW-21` chokepoint, so this
   * method never touches `card.sessions` directly. Does NOT promote the minted record to active —
   * a reserved session becomes active only on saga SUCCESS, inside `completeStart`
   * (`D-NOPROMOTE-ON-RESERVE`).
   * @remarks Refuses (named, logged, `null`, no mutation) when the card is unknown OR owns no
   * active session at all: there is nothing to "start ANOTHER session" from. This is the
   * server-side re-validation of the client's intent flag — the flag is never trusted to imply a
   * target.
   * @remarks `card.nextSessionOrdinal` advances BEFORE the mint can fail, so the counter has
   * already moved even if a later saga step fails and the reservation is rolled back — a retry
   * reserves a FRESH ordinal rather than colliding with the failed attempt's surviving branch
   * (`D-ROLLBACK`). The counter never decrements anywhere in the codebase.
   * @remarks The reserved record inherits the ACTIVE session's `workspace` (the ticket's source
   * repo/base pairs), which is identical across a ticket's sessions — only `workspacePath`, the
   * per-session worktree parent, differs, and `completeStart` sets that. Without this inheritance
   * the sibling never receives a `workspace` at all: `setCardWorkspace` writes through
   * `setActiveSession` with no explicit target, so it lands on whichever session is active, and a
   * reserved sibling is deliberately NOT active yet (`D-NOPROMOTE-ON-RESERVE`), while
   * `completeStart`'s patch carries only the four `SessionFields`. The two consequences are both
   * silent: `artifact-detect` gates its probe on `rec.workspace != null`, so the sibling's PRs
   * would never be probed (defeating `ARTIFACT-01` for the exact N>=2 case it exists for), and the
   * closing six-field mirror re-derives `card.workspace` from the newly promoted record, wiping the
   * card's own repo list that `cleanupWorkspace` reads.
   * @remarks `inheritFrom`, when supplied, resolves against `card.sessions` and is refused BEFORE
   * `card.nextSessionOrdinal` advances — a refused reservation must not consume an ordinal, so the
   * resolve-or-refuse guard runs first. This is what makes "an unresolvable parent id can never be
   * persisted" a structural property of the mint rather than a hope. The resolved record is a
   * SEPARATE lookup from `parent` above (the ACTIVE session, used for `workspace` seeding): when
   * `inheritFrom` names a non-active sibling the two are different records, and both are correct as
   * written — `workspace` is identical across a ticket's sessions, while lineage must name the
   * session the caller actually chose. `builtFrom` rides the existing `mintSibling` patch
   * conditionally, so a non-inherited reservation's record carries no `builtFrom` key at all — one
   * synchronous mutation, the `NEW-21` chokepoint intact, no new store method.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   * @see docs/ARCHITECTURE.md#session-inheritance
   */
  reserveNewSession(
    cardId: string,
    identifier: string,
    inheritFrom?: string,
  ): Promise<ReservedSession | null> {
    let reserved: ReservedSession | null = null;
    return this.enqueue(() => {
      const card = this.cards.get(cardId);
      if (!card) {
        console.error(
          `[store] reserveNewSession target card ${cardId} does not resolve, refusing`,
        );
        return [];
      }
      if (
        card.activeSessionId == null ||
        !card.sessions?.some((s) => s.id === card.activeSessionId)
      ) {
        console.error(
          `[store] card ${cardId}: reserveNewSession requires an existing active session, refusing`,
        );
        return [];
      }
      const inheritedParent =
        inheritFrom != null
          ? card.sessions?.find((s) => s.id === inheritFrom)
          : undefined;
      if (inheritFrom != null && inheritedParent == null) {
        console.error(
          `[store] card ${cardId}: reserveNewSession inheritFrom ${inheritFrom} does not resolve, refusing`,
        );
        return [];
      }
      const ordinal = card.nextSessionOrdinal ?? 2;
      card.nextSessionOrdinal = ordinal + 1;
      const sessionName = `${identifier}-${ordinal}`;
      const parent = card.sessions?.find((s) => s.id === card.activeSessionId);
      const sessionId = this.setActiveSession(
        card,
        {
          branch: sessionName,
          workspace: parent?.workspace,
          ...(inheritFrom != null ? { builtFrom: inheritFrom } : {}),
        },
        undefined,
        false,
        true,
      );
      if (sessionId === undefined) return [];
      reserved = {
        sessionId,
        ordinal,
        sessionName,
        parentBranch: inheritedParent?.branch,
      };
      return [];
    }).then(() => reserved);
  }

  /** Roll a reservation back. See docs/adr/session-fields.md. */
  rollbackReservedSession(cardId: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(cardId);
      if (!card) {
        console.error(
          `[store] rollbackReservedSession target card ${cardId} does not resolve, refusing`,
        );
        return [];
      }
      const target = card.sessions?.find((s) => s.id === sessionId);
      if (!target) {
        console.error(
          `[store] card ${cardId}: rollback target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      this.removeSessionRecord(card, sessionId);
      return [];
    });
  }

  /**
   * Record a structured terminal (ttyd) failure.
   *
   * @remarks Never logs card or stderr contents.
   */
  setTerminalError(id: string, e: TerminalError): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.terminalError = e;
      return [];
    });
  }

  /**
   * Apply a parsed DISPATCH_STATUS marker (Phase 4, MARK-01/02) in ONE atomic mutation: set the target
   * column, the status reason/summary, AND the dedup key `lastMarker` together. Modeled on
   * recordTtydExit — a single enqueue so the SSE broadcast never carries a torn frame with the
   * column moved but the reason/marker not yet applied (WR-01). Callers pass column="needs_input"
   * for a NEEDS_INPUT marker, "agent_done" for DONE, and the NORMALIZED marker key
   * (`kind + " " + reason`, see parse.ts markerKey) — never the raw pane line, so a rewrap of the
   * same marker never re-fires. `statusReason` undefined clears it (an empty reason still fires
   * the move but shows no placeholder copy, per UI-SPEC). No-op if the id is unknown.
   *
   * A marker NEVER moves a card out of `APPLY_MARKER_EXCLUDED_SOURCES` (To Do, Done, or Inbox) —
   * checked INSIDE the mutator (live Map, so a queued drag to Done wins over a concurrently-scanned
   * marker): a To Do card with a surviving session (e.g. interrupted-saga + Retry showing) must not
   * bypass the start flow, a card the user parked in Done stays parked, and (BOARD-06) an Inbox
   * card — structurally never carrying a `tmuxSession`, so no live caller reaches this path today —
   * is now excluded by an explicit allowlist rather than that accident. Cards in in_progress /
   * needs_input / agent_done / in_review remain eligible (an Agent Done card CAN move to Needs
   * Input on a new distinct marker — intended). SECURITY: never logs card, reason, or pane contents.
   *
   * A card in `MARKER_CONSUMED_SOURCES` consumes the marker: the key is recorded, the
   * move, reason, mirror and event are skipped (see the Parked paragraph under In Review Lifecycle).
   *
   * `WR-05`: `eventType` is supplied by the CALLER, not derived from `column` in here — a target
   * column and its activity-event type happen to correspond 1:1 today only because there are
   * exactly two attention targets; deriving it here would silently mislabel a future third target.
   * @remarks `sessionId` (Phase 91) is the RESOLVED session record's own id, required and
   * defaulting to `card.activeSessionId` when the caller passes `undefined`. The dedup guard and
   * the `lastMarker` write both target THAT session's own field, mirrored to the card's flat
   * `lastMarker` only when the target IS the active session — a sibling's marker can never dedup
   * against or clobber another session's. `column`, `statusReason`, `mirrorMemberColumn`, and the
   * emitted event stay CARD-level and unchanged: one card has one column regardless of how many
   * sessions it owns. A card with no resolvable session record (pre-entity/corrupt) degrades to
   * the pre-Phase-91 card-level dedup/write exactly, matching this file's other corrupt-card
   * fallbacks.
   * @remarks `opts.again` applies a key that the session already holds, for an equal status line of a
   * new turn. `opts.notice` lands in the same mutation, so no snapshot shows the move without it.
   * @see docs/ARCHITECTURE.md#single-writer-store
   * @see docs/ARCHITECTURE.md#column-transition-specification
   */
  applyMarker(
    id: string,
    sessionId: string | undefined,
    column: Column,
    statusReason: string | undefined,
    markerKey: string,
    eventType: Extract<EventType, "status_needs_input" | "status_agent_done">,
    opts: {
      again?: boolean;
      notice?: CardNotice;
      when?: (card: Card) => boolean;
    } = {},
  ): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (
        !c ||
        APPLY_MARKER_EXCLUDED_SOURCES.includes(c.column) ||
        opts.when?.(c) === false
      )
        return [];
      const targetId = sessionId ?? c.activeSessionId;
      const target = c.sessions?.find((s) => s.id === targetId);
      const dedupKey = target ? target.lastMarker : c.lastMarker;
      if (dedupKey === markerKey && opts.again !== true) return [];
      const from = c.column;
      const consumed = MARKER_CONSUMED_SOURCES.includes(from);
      if (!consumed) {
        c.column = column;
        if (from !== column) c.columnSince = new Date().toISOString();
        this.mirrorMemberColumn(c, column);
        c.statusReason = statusReason;
        c.notice = opts.notice;
      }
      if (target) {
        target.lastMarker = markerKey;
        if (targetId === c.activeSessionId) c.lastMarker = markerKey;
      } else {
        c.lastMarker = markerKey;
      }
      if (consumed) return [];
      return [
        this.event(eventType, {
          cardId: id,
          fromCol: from,
          toCol: column,
          reason: statusReason ?? null,
        }),
      ];
    });
  }

  /**
   * Forget the last notice of a card after a reply of the user.
   *
   * @remarks An equal reason notifies again.
   */
  clearNotice(id: string): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (c) c.notice = undefined;
      return [];
    });
  }

  /** Clear the consumed-marker dedup key. See docs/adr/status-marker.md. */
  clearLastMarker(
    id: string,
    sessionId: string | undefined,
    restore?: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (!c) return [];
      const targetId = sessionId ?? c.activeSessionId;
      const target = c.sessions?.find((s) => s.id === targetId);
      if (target) target.lastMarker = restore;
      if (targetId === c.activeSessionId) c.lastMarker = restore;
      return [];
    });
  }

  /**
   * Flip a parked card (Needs Input, Agent Done, or In Review) back to In Progress once the agent
   * responds (Phase 4, MARK-03; widened BOARD-06/FLOW-02 to all of `FLIP_BACK_SOURCES`): clear
   * statusReason in ONE atomic mutation. The target is always `in_progress` — no
   * return-to-previous-column history state. No-op if the id is unknown.
   *
   * The column check lives INSIDE the mutator (the applyIssues precedent): a caller's read of the
   * card's column happens outside the queue, so a manual drag can already be queued ahead of this
   * flip. Re-checking against the live Map here makes the flip a no-op unless the card is STILL in
   * one of `FLIP_BACK_SOURCES` — a queued drag (e.g. to Done) can never be silently reverted.
   *
   * @remarks FLOW-05: flipping out of `needs_input` MUST stay byte-identical to before this
   * plan, including leaving `lastMarker` UNTOUCHED — the still-visible NEEDS_INPUT marker line
   * must not re-fire on the next tick (the watcher dedups on `lastMarker`). FLOW-02: flipping out
   * of `agent_done`/`in_review` (`FLIP_BACK_CLEARS_LAST_MARKER`) CLEARS `lastMarker` instead —
   * without this, an agent that re-emits the identical `DISPATCH_STATUS: DONE` text would dedup
   * against the still-standing key at `applyMarker`'s guard and the card could never repeat the
   * flip. The clearing is keyed on the PRE-mutation source column, never the target, so the two
   * edges' behavior can never accidentally swap.
   * @remarks Clearing the key has a CROSS-MODULE consequence the store cannot see: `lastMarker` is
   * also the level-triggered pane watcher's only defence against re-applying a marker whose text
   * is still on screen, which is precisely why the `needs_input` edge keeps it. A pane tick already
   * past its channel gate, holding a decision computed before this mutation, would otherwise
   * re-apply the consumed DONE and drag the card back to Agent Done. `scanSession` therefore
   * re-checks the card's `column` and `lastMarker` against the values it decided on immediately
   * before dispatching; do not remove that check on the belief that the channel gate makes it
   * unnecessary.
   * @remarks `sessionId` (Phase 91) is the RESOLVED session record's own id, required and
   * defaulting to `card.activeSessionId` when the caller passes `undefined`. `lastMarker`
   * clearing (FLOW-02) is scoped to THAT session's own field, mirrored to the card only when the
   * target IS the active session. CONTEXT locks a cross-session gate on top of every existing
   * rule: leaving `needs_input` requires that no session the card owns which can still ANSWER
   * holds a needs-input marker, not merely that the firing session stopped — a card where any
   * OTHER session is still live (`tmuxSession != null`) AND its `lastMarker` starts with
   * {@link NEEDS_INPUT_MARKER_PREFIX} suppresses the whole move (per-session state untouched, no
   * event, column stays where it is), so a ticket with a live sibling still waiting on the user
   * never silently reads as answered. At N=1 no other session can ever exist, so this branch is
   * unreachable and behavior is byte-identical to before this remark.
   * @remarks (`CR-01`) The liveness half of that gate is load-bearing, not defensive. `lastMarker`
   * is per-session state that NO path clears on a session that is dead or cleaned up — the pane
   * watcher's `clearLastMarker` only ever runs for a session still in `sessionsWithTmux()` — so a
   * gate that consulted dead siblings too would be a ONE-WAY LATCH: the first sibling to record a
   * pause marker and then die would freeze the card in `needs_input` permanently, with no
   * user-visible reason and no path back but a manual drag. A session whose tmux pane is gone is
   * definitionally not waiting on the user, so it must not hold the card. `markSessionLost` clears
   * the dying session's `lastMarker` for the same reason; the two together are what give the gate
   * an invalidation path.
   * @remarks `reason` replaces the cleared status reason in the same mutation, so a marker queued
   * after the move cannot lose its own reason to it.
   * @returns `true` when the card actually moved, `false` when the move was suppressed (unknown
   * card, ineligible source column, or the cross-session gate above). The pane watcher needs this
   * because `decideScan` CONSUMES its flip-back baseline on the decision: without a signal it
   * would discard the evidence for a move the store silently refused, and the retry would need two
   * fresh divergent ticks an agent that has finished replying never produces.
   * @see docs/ARCHITECTURE.md#column-transition-specification
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  flipBack(
    id: string,
    sessionId: string | undefined,
    reason?: string,
    eventReason = "agent responded",
  ): Promise<boolean> {
    let moved = false;
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (
        !c ||
        c.paused?.by === "user" ||
        !FLIP_BACK_SOURCES.includes(c.column)
      )
        return [];
      const from = c.column;
      const targetId = sessionId ?? c.activeSessionId;
      if (
        from === "needs_input" &&
        (c.sessions ?? []).some(
          (s) =>
            s.id !== targetId &&
            (s.tmuxSession != null || s.state === "permission_prompt") &&
            s.lastMarker?.startsWith(NEEDS_INPUT_MARKER_PREFIX),
        )
      ) {
        return [];
      }
      moved = true;
      const target = "in_progress";
      c.column = target;
      c.columnSince = new Date().toISOString();
      this.mirrorMemberColumn(c, target);
      c.statusReason = reason;
      if (FLIP_BACK_CLEARS_LAST_MARKER.includes(from)) {
        const targetSession = c.sessions?.find((s) => s.id === targetId);
        if (targetSession) {
          targetSession.lastMarker = undefined;
          if (targetId === c.activeSessionId) c.lastMarker = undefined;
        } else {
          c.lastMarker = undefined;
        }
      }
      return [
        this.event("move_auto", {
          cardId: id,
          fromCol: from,
          toCol: target,
          reason: eventReason,
        }),
      ];
    }).then(() => moved);
  }

  setPendingWork(
    id: string,
    sessionId: string | undefined,
    value: Session["pendingWork"],
  ): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      const target = c?.sessions?.find(
        (s) => s.id === (sessionId ?? c.activeSessionId),
      );
      if (target) target.pendingWork = value;
      return [];
    });
  }

  clearTurnStarted(id: string, sessionId: string): Promise<void> {
    return this.enqueue(() => {
      const target = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (target?.turnStartedAt === undefined) return null;
      delete target.turnStartedAt;
      return [];
    });
  }

  setTurnStarted(
    id: string,
    sessionId: string,
    value: Session["turnStartedAt"],
  ): Promise<void> {
    return this.enqueue(() => {
      const target = this.cards
        .get(id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (
        !target ||
        (target.turnStartedAt === value && target.turnEndedAt === undefined)
      )
        return null;
      if (value === undefined) delete target.turnStartedAt;
      else target.turnStartedAt = value;
      delete target.turnEndedAt;
      return [];
    });
  }

  setTurnEnded(
    id: string,
    sessionId: string | undefined,
    value: Session["turnEndedAt"],
  ): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      const target = c?.sessions?.find(
        (s) => s.id === (sessionId ?? c.activeSessionId),
      );
      if (!target || target.turnEndedAt === value) return null;
      if (value !== undefined) delete target.turnStartedAt;
      target.turnEndedAt = value;
      return [];
    });
  }

  /**
   * Synchronous read of all cards that currently have a live tmux session.
   *
   * @remarks Returns live Map entries. Callers must NOT mutate them.
   */
  cardsWithSession(scope: BoardScope): Card[] {
    return [...this.cards.values()].filter(
      (c) => inScope(c, scope) && c.tmuxSession != null,
    );
  }

  /**
   * Synchronous read of every card a board shows.
   *
   * @remarks Returns live Map entries. Callers must not mutate them and must redact before
   * anything leaves the process.
   */
  listCards(scope: BoardScope): Card[] {
    return [...this.cards.values()].filter((c) => inScope(c, scope));
  }

  /** Synchronous read of every (card, session) pair with a live tmux session. See docs/adr/session-fields.md. */
  sessionsWithTmux(scope: BoardScope): {
    card: Card;
    session: Session & { tmuxSession: string };
  }[] {
    const out: { card: Card; session: Session & { tmuxSession: string } }[] =
      [];
    for (const card of this.cards.values()) {
      if (!inScope(card, scope)) continue;
      let yielded = false;
      for (const session of card.sessions ?? []) {
        if (session.tmuxSession != null) {
          out.push({
            card,
            session: session as Session & { tmuxSession: string },
          });
          yielded = true;
        }
      }
      if (yielded || card.tmuxSession == null) continue;
      if (!this.warnedOrphanFlatSessions.has(card.id)) {
        this.warnedOrphanFlatSessions.add(card.id);
        console.error(
          `[store] card ${card.id}: flat tmuxSession is set but no session record carries it; scanning the flat mirror so the dead-session repair path still runs`,
        );
      }
      out.push({
        card,
        session: {
          id: card.activeSessionId ?? "",
          createdAt: card.updatedAt,
          updatedAt: card.updatedAt,
          tmuxSession: card.tmuxSession,
          ttydPort: card.ttydPort,
          hookToken: card.hookToken,
          claudeSessionId: card.claudeSessionId,
          workspacePath: card.workspacePath,
          workspace: card.workspace,
          lastMarker: card.lastMarker,
          hookRoutedAt: card.hookRoutedAt,
          prs: card.prs,
          prsUnknown: card.prsUnknown,
        },
      });
    }
    return out;
  }

  /** Synchronous read of every (card, session) pair whose automatic-cleanup schedule has elapsed. See docs/adr/cleanup-outcomes.md. */
  sessionsDueForCleanup(
    scope: BoardScope,
    now: number,
  ): { card: Card; sessionId: string | undefined; dueAt: number }[] {
    const out: { card: Card; sessionId: string | undefined; dueAt: number }[] =
      [];
    for (const card of this.cards.values()) {
      if (!inScope(card, scope)) continue;
      if (card.column !== "done" || this.isStarting(card.id)) continue;
      let yielded = false;
      for (const session of card.sessions ?? []) {
        if (session.cleanupDueAt != null && session.cleanupDueAt <= now) {
          out.push({
            card,
            sessionId: session.id,
            dueAt: session.cleanupDueAt,
          });
          yielded = true;
        }
      }
      if (yielded) continue;
      if (card.cleanupDueAt != null && card.cleanupDueAt <= now) {
        if (!this.warnedOrphanDueCards.has(card.id)) {
          this.warnedOrphanDueCards.add(card.id);
          console.error(
            `[store] card ${card.id}: due cleanupDueAt is set at the card level but no session record carries it; scanning the flat mirror so cleanup still runs`,
          );
        }
        out.push({ card, sessionId: undefined, dueAt: card.cleanupDueAt });
      }
    }
    return out;
  }

  /** Manual drag move. See docs/adr/cleanup-outcomes.md. */
  moveCardManual(
    id: string,
    column: Column,
    validate?: (card: Card) => Error | undefined,
  ): Promise<ColumnChange[]> {
    let changes: ColumnChange[] = [];
    let refusal: Error | undefined;
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (!c) return [];
      const from = c.column;
      if (!isManualMoveAllowed(from, column)) return [];
      refusal = validate?.(c);
      if (refusal) return [];
      const moved = [c, ...(c.memberIds ?? []).map((m) => this.cards.get(m))]
        .filter((card): card is Card => card != null)
        .map((card) => ({ card, fromCol: card.column }));
      c.column = column;
      if (from !== column) c.columnSince = new Date().toISOString();
      this.mirrorMemberColumn(c, column);
      changes = moved
        .filter(({ card, fromCol }) => card.column !== fromCol)
        .map(({ card, fromCol }) => ({
          id: card.id,
          fromCol,
          toCol: card.column,
        }));
      if (from !== "done" && column === "done") {
        const sessions = c.sessions ?? [];
        const dueAt = Date.now() + this.cleanupDelayMs;
        for (const s of sessions) {
          if (
            s.tmuxSession != null ||
            s.workspacePath != null ||
            s.codexStopPending
          ) {
            s.cleanupDueAt = dueAt;
          }
        }
        if (sessions.length === 0) {
          if (c.tmuxSession != null || c.workspacePath != null) {
            c.cleanupDueAt = dueAt;
          }
        } else {
          c.cleanupDueAt = sessions.find(
            (s) => s.id === c.activeSessionId,
          )?.cleanupDueAt;
        }
      }
      if (from === "done" && column !== "done") {
        for (const s of c.sessions ?? []) {
          s.cleanupDueAt = undefined;
          if (s.state === "stopped") {
            writeSessionState(s, "lost");
            s.stateSince = new Date().toISOString();
          }
        }
        c.cleanupDueAt = undefined;
      }
      if (from === "inbox" && column === "todo") {
        c.promotedAt = new Date().toISOString();
      }
      if (from === "inbox" && column !== "inbox") {
        delete c.inboxDismissedAt;
      }
      if (column !== "needs_input" && column !== "agent_done") {
        c.statusReason = undefined;
      }
      if (from === column) return [];
      return [
        this.event(column === "done" ? "status_done" : "move_manual", {
          cardId: id,
          fromCol: from,
          toCol: column,
          source: "user",
        }),
      ];
    }).then(() => {
      if (refusal) throw refusal;
      return changes;
    });
  }

  /** Successful start. See docs/adr/session-fields.md. */
  completeStart(
    id: string,
    sessionId: string | undefined,
    s: StartedSessionFields,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((sess) => sess.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: complete-start target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      const prev = card.column;
      this.setActiveSession(
        card,
        {
          workspacePath: s.workspacePath,
          tmuxSession: s.tmuxSession,
          ttydPort: s.ttydPort,
          branch: s.branch,
          claudeAccountId: s.claudeAccountId,
          terminalMove: undefined,
          ...(s.accountPinned ? { accountPinned: true } : {}),
          ...(s.replacedPendingAccountId !== undefined &&
          s.replacedPendingAccountId === target?.pendingClaudeAccountId
            ? { pendingClaudeAccountId: undefined }
            : {}),
        },
        sessionId,
        sessionId !== undefined,
      );
      if (target?.state === "released") {
        writeSessionState(target, "idle");
        target.stateSince = new Date().toISOString();
        delete target.stateReason;
      }
      if (card.activeSessionId === resolvedId) card.branch = s.branch;
      card.column = "in_progress";
      this.mirrorMemberColumn(card, "in_progress");
      card.provisioningStep = null;
      delete card.provisioningIntent;
      card.startError = null;
      card.startWarning = null;
      card.sessionLost = false;
      card.resumeError = null;
      return [
        this.event("session_start", {
          cardId: id,
          fromCol: prev,
          toCol: "in_progress",
        }),
      ];
    });
  }

  /**
   * Column-preserving Resume of a dead In Review session (REV-04) in ONE atomic mutation: set
   * `tmuxSession` and clear `sessionLost` (plus the stale ttyd port and terminal error) so the
   * SessionLostSection hides and the terminal region returns. DELIBERATELY never writes the
   * card's column — that omission is the entire reason this method exists, unlike the other two
   * session-setters which force `in_progress` and would yank an In Review card out of its column.
   * A column-preserving mutation performs no non-drag promotion, so it coexists safely with the
   * reconcile/watcher IN-03 hazard. No-op if the id is unknown. SECURITY: never logs card contents.
   * @remarks `sessionId` is the saga's captured target, resolved the way
   * `markSessionLost` resolves its own: an omitted/stale id degrades to `card.activeSessionId`.
   * Without it, an active-pointer switch during the resume would stamp the fresh tmux name onto
   * whichever sibling happens to be active at completion time.
   * @see docs/ARCHITECTURE.md#in-review-lifecycle
   */
  resumeSession(
    id: string,
    { session, preserveStatus }: { session: string; preserveStatus?: boolean },
    sessionId?: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const target = card.sessions?.find((s) => s.id === sessionId);
      this.setActiveSession(
        card,
        {
          tmuxSession: session,
          ttydPort: undefined,
        },
        target ? sessionId : undefined,
      );
      const resumed = card.sessions?.find(
        (s) => s.id === (target ? sessionId : card.activeSessionId),
      );
      if (resumed?.state === "stopped") {
        delete resumed.state;
        delete resumed.stateSince;
        delete resumed.stateReason;
      }
      card.sessionLost = false;
      card.terminalError = null;
      card.resumeError = null;
      if (!preserveStatus) card.statusReason = "Resumed, reattached";
      return [
        this.event("session_resume", {
          cardId: id,
          fromCol: card.column,
          toCol: card.column,
          reason: "resumed",
        }),
      ];
    });
  }

  /**
   * Clear a prior resume-failure notice at the start of a new resume attempt.
   *
   * @remarks A repeat failure produces a fresh null→set transition the SessionLostSection's
   * effect can observe.
   */
  clearResumeError(id: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.resumeError = null;
      return [];
    });
  }

  private readonly beforePause = new WeakMap<
    NonNullable<Card["paused"]>,
    Pick<Card, "statusReason" | "columnSince" | "notice">
  >();

  /**
   * Write the paused mark when the card still runs the session that pause read.
   *
   * @remarks The check and the write share one mutator, so a lost card or a changed active session
   * cannot take a mark that points at the wrong processes.
   */
  markCardPaused(
    id: string,
    sessionId: string,
    mark: NonNullable<Card["paused"]>,
  ): Promise<boolean> {
    let wrote = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const session = card?.sessions?.find((s) => s.id === sessionId);
      if (
        !card ||
        card.sessionLost ||
        card.activeSessionId !== sessionId ||
        !session?.tmuxSession
      )
        return [];
      card.paused = mark;
      wrote = true;
      if (mark.by !== "user" || card.column !== "in_progress") return [];
      this.beforePause.set(mark, {
        notice: card.notice,
        statusReason: card.statusReason,
        columnSince: card.columnSince,
      });
      card.column = "needs_input";
      card.columnSince = mark.at;
      card.statusReason = "Paused by you";
      card.notice = { key: "user_pause", repeat: true };
      this.mirrorMemberColumn(card, card.column);
      return [
        this.event("status_needs_input", {
          cardId: id,
          fromCol: "in_progress",
          toCol: card.column,
          reason: card.statusReason,
        }),
      ];
    }).then(() => wrote);
  }

  setPausedPids(id: string, pids: number[]): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.paused) card.paused = { ...card.paused, pids };
      return [];
    });
  }

  /**
   * Clear the pause on a card.
   *
   * @remarks The pause time and reason identify the move that this mark owns. Check for work in
   * the same mutation so a later move cannot be overwritten.
   */
  clearCardPaused(
    id: string,
    failed?: NonNullable<Card["paused"]>,
    hasWork?: (card: Card) => boolean,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      const mark = card?.paused;
      if (!card || !mark || (failed && mark !== failed)) return [];
      card.paused = null;
      if (
        mark.by !== "user" ||
        card.column !== "needs_input" ||
        card.columnSince !== mark.at ||
        card.statusReason !== "Paused by you"
      )
        return [];
      if (failed) {
        const previous = this.beforePause.get(failed);
        if (!previous) return [];
        card.columnSince = previous.columnSince;
        card.statusReason = previous.statusReason;
        card.notice = previous.notice;
      } else {
        if (!hasWork?.(card)) return [];
        card.columnSince = new Date().toISOString();
        card.statusReason = undefined;
      }
      card.column = "in_progress";
      this.mirrorMemberColumn(card, card.column);
      return [
        this.event("move_auto", {
          cardId: id,
          fromCol: "needs_input",
          toCol: card.column,
          reason: failed ? "Pause failed" : "Work resumed",
        }),
      ];
    });
  }

  /**
   * Record a resume-saga failure (REV-04) in ONE atomic mutation (markSessionLost precedent):
   * restore `sessionLost`, clear any partial session fields, and set the fixed failure copy the
   * SessionLostSection renders. The SSE frame this broadcasts is the ONLY failure signal the
   * client ever gets — the route's 202 resolved before the saga ran — so without this write the
   * panel's "Resuming…" state would be permanent. The copy is a constant, so no tmux/claude
   * stderr or pane text can leak (SECURITY, matches setStartError). `hookToken` is cleared AND
   * unregistered with the session fields (clearHookToken). No-op if the id is unknown.
   * @remarks `sessionId` is the saga's captured target, resolved like
   * {@link resumeSession}'s own. `sessionLost` is DERIVED from every session the card owns
   * (markSessionLost's rule) rather than asserted: a failed sub-session resume on a card with a
   * live sibling must not flip the whole card to Lost, and the card-level artifact clears are
   * gated on that same derived full loss.
   * @see docs/ARCHITECTURE.md#in-review-lifecycle
   */
  recordResumeFailure(
    id: string,
    sessionId?: string,
    reason?: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const target = card.sessions?.find((s) => s.id === sessionId);
      const resolvedId = target ? sessionId : undefined;
      this.setActiveSession(
        card,
        {
          tmuxSession: undefined,
          ttydPort: undefined,
        },
        resolvedId,
      );
      this.clearHookToken(card, resolvedId);
      const sessions = card.sessions ?? [];
      card.sessionLost =
        sessions.length === 0 || sessions.every((s) => s.tmuxSession == null);
      if (card.sessionLost) {
        card.terminalError = null;
        card.prs = undefined;
        card.prsUnknown = undefined;
      }
      card.resumeError = reason
        ? `Resume failed: ${reason}`
        : "Resume failed. The worktree may be gone. Use Restart to begin a fresh session in the same branch.";
      return [this.event("resume_failed", { cardId: id })];
    });
  }

  /** Record a non-fatal Done-cleanup failure. See docs/adr/cleanup-outcomes.md. */
  recordCleanupWarning(
    id: string,
    sessionId: string | undefined,
    warning: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: record-cleanup-warning target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      const wasActive = resolvedId === card.activeSessionId;
      this.setActiveSession(
        card,
        {
          tmuxSession: undefined,
          ttydPort: undefined,
          claudeSessionId: undefined,
        },
        resolvedId,
      );
      this.clearHookToken(card, resolvedId);
      if (target) {
        target.cleanupWarning = warning;
        target.cleanupDueAt = undefined;
        target.cleanupAttempt = (target.cleanupAttempt ?? 0) + 1;
      }
      card.cleanupAttempt = (card.cleanupAttempt ?? 0) + 1;
      if (wasActive) {
        card.cleanupWarning = warning;
        card.terminalError = null;
        card.prs = undefined;
        card.prsUnknown = undefined;
        card.cleanupDueAt = undefined;
      }
      return [
        this.event("cleanup", {
          cardId: id,
          fromCol: "done",
          toCol: "done",
          reason: warning,
        }),
      ];
    });
  }

  /** Successful Done-cleanup quiet-state clear. See docs/adr/cleanup-outcomes.md. */
  finishCleanup(id: string, sessionId: string | undefined): Promise<void> {
    return this.enqueue(() => {
      const c = this.cards.get(id);
      if (!c) return [];
      const resolvedId = sessionId ?? c.activeSessionId;
      const target = c.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: finish-cleanup target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      const wasActive = resolvedId === c.activeSessionId;
      const pausedPids = wasActive ? c.paused?.pids : undefined;
      const pausedAt = wasActive ? c.paused?.at : undefined;
      this.setActiveSession(
        c,
        {
          tmuxSession: undefined,
          ttydPort: undefined,
          workspacePath: undefined,
          claudeSessionId: undefined,
        },
        resolvedId,
      );
      this.clearHookToken(c, resolvedId);
      if (target) {
        delete target.codexStopPending;
        target.cleanupWarning = undefined;
        target.cleanupBlocked = undefined;
        target.cleanupDueAt = undefined;
        target.cleanupAttempt = (target.cleanupAttempt ?? 0) + 1;
      }
      c.cleanupAttempt = (c.cleanupAttempt ?? 0) + 1;
      if (wasActive) {
        c.sessionLost = false;
        c.paused = null;
        c.terminalError = null;
        c.cleanupWarning = undefined;
        c.cleanupBlocked = undefined;
        c.cleanupDueAt = undefined;
        c.prs = undefined;
        c.prsUnknown = undefined;
      }
      this.removeSessionRecord(c, resolvedId);
      return [
        this.event("cleanup", {
          cardId: id,
          fromCol: "done",
          toCol: "done",
          ...(pausedPids?.length ? { pausedPids, pausedAt } : {}),
        }),
      ];
    });
  }

  /**
   * Reset a started card to a pristine Inbox card: every session record is released
   * and removed, and every start, cleanup and artifact field is cleared, in one mutation.
   * @remarks Callers kill tmux/ttyd and remove the workspace and branch BEFORE this runs. Each
   * record is cleared through `setActiveSession` and `clearHookToken` before `removeSessionRecord`,
   * the `finishCleanup` order, so the last removal never hits the refusing-to-project branch.
   * @see docs/ARCHITECTURE.md#reset
   */
  resetCard(id: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const from = card.column;
      const pausedPids = card.paused?.pids;
      const pausedAt = card.paused?.at;
      for (const s of [...(card.sessions ?? [])]) {
        this.setActiveSession(
          card,
          {
            tmuxSession: undefined,
            ttydPort: undefined,
            workspacePath: undefined,
            workspace: undefined,
            claudeSessionId: undefined,
            branch: undefined,
          },
          s.id,
        );
        this.clearHookToken(card, s.id);
        this.removeSessionRecord(card, s.id);
      }
      card.branch = undefined;
      card.claudeAccountId = undefined;
      card.nextSessionOrdinal = undefined;
      card.paused = null;
      card.sessionLost = undefined;
      card.lastMarker = undefined;
      card.statusReason = undefined;
      card.promotedAt = undefined;
      delete card.inboxDismissedAt;
      card.outputChangedAt = undefined;
      card.provisioningStep = null;
      delete card.provisioningIntent;
      card.startError = null;
      card.startWarning = null;
      card.startIntent = undefined;
      card.extraDirection = undefined;
      card.terminalError = null;
      card.resumeError = null;
      card.cleanupWarning = undefined;
      card.cleanupBlocked = undefined;
      card.cleanupDueAt = undefined;
      card.cleanupAttempt = undefined;
      card.prs = undefined;
      card.prsUnknown = undefined;
      card.loopProgress = undefined;
      card.column = "inbox";
      card.updatedAt = new Date().toISOString();
      return [
        this.event("session_reset", {
          cardId: id,
          fromCol: from,
          toCol: "inbox",
          source: "user",
          ...(pausedPids?.length ? { pausedPids, pausedAt } : {}),
        }),
      ];
    });
  }

  /**
   * Splice a fully-cleaned session's record out of `card.sessions` and repair the active pointer in
   * the SAME synchronous mutator as the caller — the third sanctioned writer of the NEW-21 fenced
   * set, but of the two entity fields (`sessions`, `activeSessionId`, `scripts/check-invariants.mjs`'s
   * `ENTITY_FIELDS`) ONLY. It writes no projection field itself: every projection write it needs is delegated to
   * {@link setActiveSession}, so the six-field mirror keeps its single owner. `finishCleanup` is the
   * only caller — a warned teardown (`recordCleanupWarning`) did not fully complete, so its record
   * stays present per `markSessionLost`'s clear-in-place precedent; only a SUCCESSFUL teardown
   * removes the record, which is what keeps `sessionCount` and `sessionSummaries` absent for a
   * fully-cleaned card.
   * @remarks No-op (no mutation) when no record resolves for `sessionId ?? card.activeSessionId` —
   * a card holding only flat legacy fields has no record to remove and keeps behaving as it does
   * today.
   * @remarks Non-active removal is a plain splice: if the removed record was not the active one,
   * the pointer already names something else and is left untouched.
   * @remarks Active removal promotes a remaining sibling in the SAME mutation, preferring a LIVE one
   * (`tmuxSession != null`) — `markSessionLost`'s own tie-break (`updatedAt` descending, then `id`
   * ascending) reused verbatim, not re-derived. UNLIKE `markSessionLost`, this method falls back to
   * a DEAD remaining sibling when no live one exists: `markSessionLost` never removes a record, so
   * it can safely leave the pointer where it is on an unplanned death, but this method has just
   * REMOVED the pointed-at record — leaving records present with no active pointer would be exactly
   * the "N sessions and no active one" state `--check switch-atomicity` already forbids and
   * `docs/ARCHITECTURE.md`'s session-projection-chokepoint section says a card must never be
   * observed in. The pointer is cleared to `undefined` ONLY when no record remains at all, then
   * re-projected through `setActiveSession(card, {})` — relying on the precondition that the flat
   * session fields were already cleared by the caller (`finishCleanup`'s `setActiveSession` call
   * above), so the re-derivation's own refusing-to-project branch is not taken.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  private removeSessionRecord(card: Card, sessionId: string | undefined): void {
    const resolvedId = sessionId ?? card.activeSessionId;
    const target = card.sessions?.find((s) => s.id === resolvedId);
    if (!target) return;
    this.messageQueue().records?.delete(target.id);
    this.emit("session-removed", target.id);
    const wasActive = resolvedId === card.activeSessionId;
    card.sessions = (card.sessions ?? []).filter((s) => s.id !== resolvedId);
    if (!wasActive) return;
    const byRecency = (a: Session, b: Session): number =>
      a.updatedAt === b.updatedAt
        ? a.id.localeCompare(b.id)
        : b.updatedAt.localeCompare(a.updatedAt);
    const live = card.sessions.filter((s) => s.tmuxSession != null);
    const promoted =
      live.sort(byRecency)[0] ?? [...card.sessions].sort(byRecency)[0];
    if (promoted) {
      this.setActiveSession(card, {}, promoted.id, true);
    } else {
      card.activeSessionId = undefined;
      this.setActiveSession(card, {});
    }
  }

  /** Scan for warned-but-retained session records. See docs/adr/cleanup-outcomes.md. */
  private stalePrunableSessions(
    now: number,
  ): { card: Card; sessionId: string }[] {
    const out: { card: Card; sessionId: string }[] = [];
    for (const card of this.cards.values()) {
      if (
        card.column !== "done" ||
        this.isStarting(card.id) ||
        this.isCleaningUp(card.id)
      ) {
        continue;
      }
      for (const session of card.sessions ?? []) {
        if (!session.cleanupWarning || session.tmuxSession != null) continue;
        if (session.workspacePath != null || session.claudeSessionId != null) {
          continue;
        }
        const updatedAtMs = Date.parse(session.updatedAt);
        if (!Number.isFinite(updatedAtMs)) continue;
        if (now - updatedAtMs < this.cleanupDelayMs) continue;
        out.push({ card, sessionId: session.id });
      }
    }
    return out;
  }

  /** Prune stale warned-but-retained session records. See docs/adr/cleanup-outcomes.md. */
  pruneStaleWarnedSessions(now: number): Promise<void> {
    if (this.stalePrunableSessions(now).length === 0) return Promise.resolve();
    return this.enqueue(() => {
      const events: Omit<ActivityEvent, "id">[] = [];
      for (const { card, sessionId } of this.stalePrunableSessions(now)) {
        const wasActive = sessionId === card.activeSessionId;
        this.setActiveSession(
          card,
          {
            tmuxSession: undefined,
            ttydPort: undefined,
            workspacePath: undefined,
            workspace: undefined,
            claudeSessionId: undefined,
          },
          sessionId,
        );
        this.clearHookToken(card, sessionId);
        if (wasActive) {
          card.sessionLost = false;
          card.terminalError = null;
          card.prs = undefined;
          card.prsUnknown = undefined;
        }
        this.removeSessionRecord(card, sessionId);
        const promoted = card.sessions?.find(
          (s) => s.id === card.activeSessionId,
        );
        card.cleanupWarning = promoted?.cleanupWarning;
        card.cleanupBlocked = promoted?.cleanupBlocked;
        card.cleanupDueAt = promoted?.cleanupDueAt;
        events.push(
          this.event("cleanup", {
            cardId: card.id,
            fromCol: "done",
            toCol: "done",
            reason: "Stale cleanup warning pruned after the retention window.",
          }),
        );
      }
      return events;
    });
  }

  /** Record a non-forced Done-cleanup refusal. See docs/adr/cleanup-outcomes.md. */
  recordCleanupBlocked(
    id: string,
    sessionId: string | undefined,
    blocked: { repo: string; count: number }[],
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: cleanup-blocked target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      if (target) {
        target.cleanupBlocked = blocked;
        target.cleanupAttempt = (target.cleanupAttempt ?? 0) + 1;
      }
      if (resolvedId === card.activeSessionId) card.cleanupBlocked = blocked;
      card.cleanupAttempt = (card.cleanupAttempt ?? 0) + 1;
      return [];
    });
  }

  clearCleanupBlocked(
    id: string,
    sessionId: string | undefined,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: clear-cleanup-blocked target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      if (target) target.cleanupBlocked = undefined;
      if (resolvedId === card.activeSessionId) card.cleanupBlocked = undefined;
      return [];
    });
  }

  /** Clear a card's pending automatic-cleanup schedule. See docs/adr/cleanup-outcomes.md. */
  clearCleanupDue(id: string, sessionId: string | undefined): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: clear-cleanup-due target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      if (target) target.cleanupDueAt = undefined;
      if (resolvedId === card.activeSessionId) card.cleanupDueAt = undefined;
      return [];
    });
  }

  /** Restore a due-cleanup schedule. See docs/adr/cleanup-outcomes.md. */
  restoreCleanupDue(
    id: string,
    sessionId: string | undefined,
    dueAt: number,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card || card.column !== "done") return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: restore-cleanup-due target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      if (target) target.cleanupDueAt = dueAt;
      if (resolvedId === card.activeSessionId) card.cleanupDueAt = dueAt;
      return [];
    });
  }

  /** Zero-teardown cleanup warning. See docs/adr/cleanup-outcomes.md. */
  noteCleanupWarning(
    id: string,
    sessionId: string | undefined,
    message: string,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      const resolvedId = sessionId ?? card.activeSessionId;
      const target = card.sessions?.find((s) => s.id === resolvedId);
      if (sessionId !== undefined && !target) {
        console.error(
          `[store] card ${id}: note-cleanup-warning target ${sessionId} does not resolve, refusing`,
        );
        return [];
      }
      if (target) {
        target.cleanupWarning = message;
        target.cleanupAttempt = (target.cleanupAttempt ?? 0) + 1;
      }
      if (resolvedId === card.activeSessionId) card.cleanupWarning = message;
      card.cleanupAttempt = (card.cleanupAttempt ?? 0) + 1;
      return [];
    });
  }

  listBoards(): Board[] {
    return [...this.boards.values()];
  }

  getBoard(key: BoardKey): Board | undefined {
    return this.boards.get(key);
  }

  /**
   * The board a new card of `source` lands on.
   *
   * @remarks A Linear card goes to the first board whose `linearTeamKeys` holds the team key,
   * which is the identifier prefix. Every other case goes to the default board. An archived
   * board still receives its team's cards, so a restore shows them.
   */
  private boardForNewCard(source: string, identifier: string): BoardKey {
    if (source !== "linear") return DEFAULT_BOARD_KEY;
    const teamKey = identifierPrefix(identifier);
    const board = [...this.boards.values()].find((b) =>
      b.linearTeamKeys.includes(teamKey),
    );
    return board?.key ?? DEFAULT_BOARD_KEY;
  }

  private isOpenBoard(key: BoardKey): boolean {
    const board = this.boards.get(key);
    return board != null && !board.archived;
  }

  /** Create a board. See docs/adr/board-metadata.md. */
  createBoard(input: NewBoard): Promise<CreateBoardResult> {
    let result!: CreateBoardResult;
    return this.enqueue(() => {
      const refusal = this.newBoardKeyRefusal(input.key);
      if (refusal) {
        result = refusal;
        return [];
      }
      const board: Board = {
        ...input,
        repositories: input.repositories.map((r) => ({ ...r })),
        linearTeamKeys: [...input.linearTeamKeys],
        lastUsedFolder: null,
        policy: defaultBoardPolicy(input.key),
        createdAt: new Date().toISOString(),
        archived: false,
      };
      this.boards.set(board.key, board);
      result = { ok: true, board };
      return [];
    }).then(() => result);
  }

  private newBoardKeyRefusal(
    key: string,
  ): Exclude<CreateBoardResult, { ok: true }> | null {
    if (parseBoardKey(key) === null)
      return { ok: false, reason: "invalid-key" };
    if (isReservedBoardKey(key)) return { ok: false, reason: "reserved-key" };
    const existing = this.boards.get(key);
    if (existing) {
      return { ok: false, reason: "duplicate-key", boardName: existing.name };
    }
    for (const card of this.cards.values()) {
      if (
        identifierPrefix(card.id) === key ||
        identifierPrefix(card.identifier) === key
      ) {
        return {
          ok: false,
          reason: "key-in-use",
          source: card.source ?? "linear",
        };
      }
    }
    if (this.db.listArchive().some((row) => identifierPrefix(row.id) === key)) {
      return { ok: false, reason: "key-in-use", source: "archive" };
    }
    return null;
  }

  /** Change the name, folders or Linear team keys of a board. See docs/adr/board-metadata.md. */
  updateBoard(key: BoardKey, patch: BoardPatch): Promise<Board | undefined> {
    let updated: Board | undefined;
    return this.enqueue(() => {
      const board = this.boards.get(key);
      if (!board) return [];
      if (patch.name != null) board.name = patch.name;
      if (patch.linearTeamKeys != null) {
        board.linearTeamKeys = patch.linearTeamKeys;
      }
      if (key !== DEFAULT_BOARD_KEY) {
        if (patch.workspaceRoot != null) {
          board.workspaceRoot = patch.workspaceRoot;
        }
        if (patch.repositories != null) board.repositories = patch.repositories;
      }
      updated = board;
      return [];
    }).then(() => updated);
  }

  setBoardPolicy(
    key: BoardKey,
    policy: BoardPolicy,
  ): Promise<Board | undefined> {
    let updated: Board | undefined;
    return this.enqueue(() => {
      const board = this.boards.get(key);
      if (board) {
        board.policy = { ...policy };
        updated = board;
      }
      return [];
    }).then(() => updated);
  }

  setBlockedBy(id: string, ids: string[]): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      if (ids.length === 0) delete card.blockedBy;
      else card.blockedBy = [...ids];
      return [];
    });
  }

  setBudgetWarning(id: string, warning: BudgetWarning | null): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      if (warning === null) delete card.budgetWarning;
      else card.budgetWarning = { ...warning };
      return [];
    });
  }

  setCardLaunch(
    id: string,
    launch: NonNullable<Card["launch"]>,
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.launch = { ...launch };
      return [];
    });
  }

  /**
   * Remove every card with `source === "orchestrator"` on every board and return the removed cards.
   *
   * @remarks The returned cards keep their session records, so the boot step can kill their tmux
   * sessions.
   */
  removeOrchestratorCards(): Promise<Card[]> {
    const removed: Card[] = [];
    return this.enqueue(() => {
      for (const card of this.cards.values()) {
        if (card.source !== "orchestrator") continue;
        for (const s of card.sessions ?? []) {
          if (s.hookToken) this.releaseHookToken(s.hookToken, card.id, s.id);
        }
        this.removeCardRecord(card.id);
        removed.push(card);
      }
      return [];
    }).then(() => removed);
  }

  updateLocalCardText(
    id: string,
    patch: { title?: string; description?: string },
  ): Promise<boolean> {
    let updated = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.source !== "local") return [];
      if (patch.title !== undefined) card.title = patch.title;
      if (patch.description !== undefined) card.description = patch.description;
      card.updatedAt = new Date().toISOString();
      updated = true;
      return [];
    }).then(() => updated);
  }

  addLocalComment(id: string, comment: LinearComment): Promise<boolean> {
    let added = false;
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card?.source !== "local") return [];
      card.comments = [...(card.comments ?? []), { ...comment }];
      added = true;
      return [];
    }).then(() => added);
  }

  setBoardArchived(
    key: BoardKey,
    archived: boolean,
  ): Promise<ArchiveBoardResult> {
    let result!: ArchiveBoardResult;
    return this.enqueue(() => {
      const board = this.boards.get(key);
      if (!board) {
        result = { ok: false, reason: "unknown-board" };
      } else if (archived && key === DEFAULT_BOARD_KEY) {
        result = { ok: false, reason: "default-board" };
      } else {
        board.archived = archived;
        result = { ok: true, board };
      }
      return [];
    }).then(() => result);
  }

  /** Move a card to another board. See docs/adr/board-metadata.md. */
  moveCardToBoard(id: string, target: BoardKey): Promise<MoveCardBoardResult> {
    let result!: MoveCardBoardResult;
    return this.enqueue(() => {
      const card = this.getCard(id);
      if (!card) {
        result = { ok: false, reason: "unknown-card" };
        return [];
      }
      const refusal = this.boardMoveRefusal(card, target);
      if (refusal !== null) {
        result = { ok: false, reason: refusal };
        return [];
      }
      const source = boardOf(card);
      const old = card.identifier;
      card.identifier = this.nextIdentifier(target);
      card.formerIdentifiers = [...(card.formerIdentifiers ?? []), old];
      card.boardKey = target;
      card.updatedAt = new Date().toISOString();
      this.pendingHistoryWrites.push({
        kind: "move-card",
        cardId: card.id,
        boardKey: target,
      });
      result = { ok: true, card };
      return [
        this.event("card_board_moved", {
          cardId: card.id,
          boardKey: target,
          source,
          reason: old,
        }),
      ];
    }).then(() => result);
  }

  private boardMoveRefusal(
    card: Card,
    target: BoardKey,
  ): MoveCardBoardRefusal | null {
    const board = this.boards.get(target);
    if (!board) return "unknown-board";
    if (boardOf(card) === target) return "same-board";
    if (board.archived) return "board-archived";
    if ((card.source ?? "linear") === "linear") return "linear-card";
    if (
      card.groupId != null ||
      card.source === "group" ||
      (card.memberIds?.length ?? 0) > 0
    )
      return "grouped-card";
    if (
      (card.blockedBy?.length ?? 0) > 0 ||
      [...this.cards.values()].some((c) => c.blockedBy?.includes(card.id))
    )
      return "blocked-links";
    if (card.provisioningStep != null || this.inFlightStarts.has(card.id))
      return "card-starting";
    return null;
  }

  /** Delete an archived board with its cards and their history. See docs/adr/board-metadata.md. */
  deleteBoard(
    key: BoardKey,
    cardIds?: readonly string[],
  ): Promise<DeleteBoardResult> {
    let result!: DeleteBoardResult;
    return this.enqueue(() => {
      const board = this.boards.get(key);
      const cards = [...this.cards.values()].filter((c) => boardOf(c) === key);
      const seen = new Set(cardIds);
      const refusal = !board
        ? "unknown-board"
        : key === DEFAULT_BOARD_KEY
          ? "default-board"
          : !board.archived
            ? "board-not-archived"
            : cards.some(
                  (c) =>
                    hasAnyRunningSession(c) ||
                    c.provisioningStep != null ||
                    this.inFlightStarts.has(c.id),
                )
              ? "sessions-running"
              : cardIds !== undefined &&
                  (seen.size !== cards.length ||
                    cards.some((c) => !seen.has(c.id)))
                ? "board-changed"
                : null;
      if (refusal !== null) {
        result = { ok: false, reason: refusal };
        return [];
      }
      for (const card of cards) {
        for (const s of card.sessions ?? []) {
          if (s.hookToken) this.releaseHookToken(s.hookToken, card.id, s.id);
        }
        this.removeCardRecord(card.id);
      }
      this.boards.delete(key);
      this.pendingHistoryWrites.push({ kind: "delete-board", boardKey: key });
      result = { ok: true, cards };
      return [
        this.event("board_deleted", {
          boardKey: DEFAULT_BOARD_KEY,
          reason: key,
        }),
      ];
    }).then(() => result);
  }

  /** Mint a new `source: "local"` card. See docs/adr/inbox-promotion.md. */
  createLocalCard(
    board: BoardKey,
    title: string,
    description: string,
  ): Promise<Card> {
    let created: Card | undefined;
    return this.enqueue(() => {
      if (!this.isOpenBoard(board)) return [];
      const identifier = this.nextIdentifier(board);
      const now = new Date().toISOString();
      created = {
        id: identifier,
        issueId: identifier,
        identifier,
        title,
        description,
        priority: 0,
        column: "todo",
        updatedAt: now,
        promotedAt: now,
        source: "local",
        boardKey: board,
      };
      this.cards.set(created.id, created);
      return [
        this.event("local_created", {
          cardId: created.id,
          toCol: "todo",
          source: "local",
        }),
      ];
    }).then(() => {
      if (!created) throw new BoardUnavailableError(board);
      return created;
    });
  }

  /** Mint a new `source: "group"` card. See docs/adr/group-restore.md. */
  createGroupCard(
    board: BoardKey,
    title: string,
    memberIds: string[],
  ): Promise<
    { ok: true; card: Card } | { ok: false; ineligibleIds: string[] }
  > {
    let result!:
      | { ok: true; card: Card }
      | { ok: false; ineligibleIds: string[] };
    let refused = false;
    return this.enqueue(() => {
      if (!this.isOpenBoard(board)) {
        refused = true;
        return [];
      }
      const ineligibleIds = memberIds.filter((id) => {
        const member = this.cards.get(id);
        return (
          member == null ||
          boardOf(member) !== board ||
          member.column !== "todo" ||
          member.groupId != null ||
          member.source === "group" ||
          this.isStarting(id) ||
          blocksGrouping(member)
        );
      });
      if (ineligibleIds.length > 0) {
        result = { ok: false, ineligibleIds };
        return [];
      }
      const identifier = this.nextIdentifier(groupPrefix(board));
      const now = new Date().toISOString();
      const created: Card = {
        id: identifier,
        issueId: identifier,
        identifier,
        title,
        description: null,
        priority: 0,
        column: "todo",
        updatedAt: now,
        promotedAt: now,
        source: "group",
        memberIds: [...memberIds],
        boardKey: board,
      };
      this.cards.set(created.id, created);
      for (const id of memberIds) {
        const member = this.cards.get(id);
        if (member) member.groupId = created.id;
      }
      result = { ok: true, card: created };
      return [
        this.event("group_created", {
          cardId: created.id,
          toCol: "todo",
          source: "group",
        }),
      ];
    }).then(() => {
      if (refused) throw new BoardUnavailableError(board);
      return result;
    });
  }

  /** Atomically adopt a real Linear identity. See docs/adr/card-sync.md. */
  adoptLinearIdentity(
    id: string,
    adopted: {
      identifier: string;
      url: string;
      issueId: string;
      title: string;
      description: string;
    },
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card || (card.source ?? "linear") !== "local") return [];
      const duplicates = [...this.cards.values()].filter(
        (other) => other.id !== id && other.issueId === adopted.issueId,
      );
      const unsafe = duplicates.find(
        (dup) =>
          isAdopted(dup) ||
          (dup.column !== "todo" && dup.column !== "inbox") ||
          dup.groupId != null ||
          isStartingCard(dup, this.inFlightStarts),
      );
      if (unsafe) {
        console.warn(
          `[store] sync dedup refused adoption for ${id}, duplicate ${unsafe.id} is active or has a session`,
        );
        card.syncError = `Synced to Linear as ${adopted.identifier}, but another card for that issue is already active on the board. Resolve the duplicate manually, then retry.`;
        card.syncing = undefined;
        return [];
      }
      for (const dup of duplicates) {
        this.clearHookToken(dup);
        this.removeCardRecord(dup.id);
      }
      card.source = "linear";
      card.identifier = adopted.identifier;
      card.url = adopted.url;
      card.issueId = adopted.issueId;
      card.title = adopted.title;
      card.description = adopted.description;
      card.syncError = null;
      card.syncing = undefined;
      return [
        this.event("sync_out", {
          cardId: id,
          source: "linear",
          reason: `synced to Linear as ${adopted.identifier}`,
        }),
      ];
    });
  }

  setLinearError(id: string, copy: string | null): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) card.linearError = copy;
      return [];
    });
  }

  /**
   * Record one Linear state push (the pushed state and its hold on success, the notice on failure).
   *
   * @remarks One enqueue writes the card fields and the `linear_state_pushed` event together. A
   * failure leaves the column, `linearState` and `pendingState` untouched.
   */
  recordLinearPush(
    id: string,
    push: { fromCol: Column; toCol: Column } & (
      | { ok: true; state: WorkflowState }
      | { ok: false; copy: string }
    ),
  ): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (!card) return [];
      if (push.ok) {
        const { id: stateId, name, type, color } = push.state;
        card.linearState = { id: stateId, name, type, color };
        card.pendingState = { id: stateId, at: new Date().toISOString() };
        card.linearError = null;
      } else {
        card.linearError = push.copy;
      }
      return [
        this.event("linear_state_pushed", {
          cardId: id,
          source: "user",
          fromCol: push.fromCol,
          toCol: push.toCol,
          reason: push.ok
            ? push.state.name
            : `${LINEAR_PUSH_FAILED_PREFIX}${push.copy}`,
        }),
      ];
    });
  }

  /**
   * Record a retry-safe Sync-to-Linear failure.
   *
   * @remarks Set the fixed/service-derived `syncError` copy AND clear the in-flight `syncing`
   * flag together, so the SSE broadcast never carries a torn frame with the error set but the
   * button still showing "syncing…". `message` must never be raw stdout.
   */
  recordSyncError(id: string, message: string): Promise<void> {
    return this.enqueue(() => {
      const card = this.cards.get(id);
      if (card) {
        card.syncError = message;
        card.syncing = undefined;
      }
      return [];
    });
  }

  /** Apply one source poll's items. See docs/adr/item-state.md. */
  upsertItems(
    source: string,
    incoming: readonly Item[],
    opts: { kind: SourceKind; partial?: boolean; fetchStartedAt?: number },
  ): Promise<{ inserted: number; updated: number; resolved: number }> {
    const foreign = incoming.find(
      (i) => i.source !== source || !i.id.startsWith(`${source}:`),
    );
    if (foreign) {
      return Promise.reject(
        new Error(
          `item ${foreign.id} belongs to source ${foreign.source}, not ${source}`,
        ),
      );
    }
    let counts = { inserted: 0, updated: 0, resolved: 0 };
    return this.enqueue(() => {
      const { fetchStartedAt } = opts;
      const fresh =
        fetchStartedAt === undefined
          ? incoming
          : incoming.filter(
              (i) => (this.resolvedAt.get(i.id) ?? -Infinity) < fetchStartedAt,
            );
      const result = applyItemUpserts(this.items, fresh, {
        source,
        kind: opts.kind,
        partial: opts.partial ?? false,
        now: new Date().toISOString(),
      });
      for (const item of result.upserts) this.stageItem(item);
      counts = result.counts;
      return [];
    }).then(() => counts);
  }

  private stageItem(next: Item): void {
    this.items.set(next.id, next);
    this.pendingItemUpserts.push(next);
  }

  getItem(id: string): Item | undefined {
    return this.items.get(id);
  }

  /** Set an item to unread, read or done. See docs/adr/item-state.md. */
  setItemState(
    id: string,
    state: SettableItemState,
  ): Promise<"ok" | "unknown" | "promoted"> {
    let outcome: "ok" | "unknown" | "promoted" = "unknown";
    return this.enqueue(() => {
      const current = this.items.get(id);
      if (!current) return [];
      if (current.cardId !== undefined && state !== "done") {
        outcome = "promoted";
        return [];
      }
      outcome = "ok";
      this.stageItem(
        withState(wakeItem(current, new Date().toISOString()), state),
      );
      return [];
    }).then(() => outcome);
  }

  /** Record a merged or closed pull request. See docs/adr/item-state.md. */
  resolveItem(id: string, state: "merged" | "closed"): Promise<boolean> {
    const known = this.items.get(id);
    if (
      known?.meta.prState === state &&
      !isOpenItem(known) &&
      !this.closeCardPrs(id, state, true)
    ) {
      return Promise.resolve(false);
    }
    let changed = false;
    return this.enqueue(() => {
      const now = Date.now();
      for (const [key, at] of this.resolvedAt) {
        if (now - at > RESOLVE_GUARD_MS) this.resolvedAt.delete(key);
      }
      this.resolvedAt.set(id, now);
      if (this.closeCardPrs(id, state)) changed = true;
      const current = this.items.get(id);
      if (!current) return [];
      const next: Item = isOpenItem(current)
        ? { ...withState(current, "done"), autoResolved: true }
        : { ...current };
      next.meta = { ...current.meta, prState: state };
      if (JSON.stringify(next) === JSON.stringify(current)) return [];
      changed = true;
      this.stageItem(next);
      return [];
    }).then(() => changed);
  }

  /** Set the state of every open card or session PR entry for the pull request. See docs/adr/item-state.md. */
  private closeCardPrs(
    key: string,
    state: "merged" | "closed",
    dryRun = false,
  ): boolean {
    const ref = parsePrKey(key);
    if (!ref) return false;
    let changed = false;
    for (const card of this.cards.values()) {
      for (const list of [
        card.prs,
        ...(card.sessions ?? []).map((s) => s.prs),
      ]) {
        for (const pr of list ?? []) {
          const at = parsePrUrl(pr.url);
          if (
            pr.state === "open" &&
            at?.owner.toLowerCase() === ref.owner.toLowerCase() &&
            at.name.toLowerCase() === ref.name.toLowerCase() &&
            at.number === ref.number
          ) {
            if (dryRun) return true;
            pr.state = state;
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  /** Snooze an item. See docs/adr/item-state.md. */
  snoozeItem(
    id: string,
    untilIso: string,
  ): Promise<"ok" | "unknown" | "promoted"> {
    let outcome: "ok" | "unknown" | "promoted" = "unknown";
    return this.enqueue(() => {
      const current = this.items.get(id);
      if (!current) return [];
      if (current.cardId !== undefined) {
        outcome = "promoted";
        return [];
      }
      outcome = "ok";
      const next: Item = {
        ...current,
        state: "snoozed",
        snoozedUntil: untilIso,
      };
      delete next.autoResolved;
      this.stageItem(next);
      return [];
    }).then(() => outcome);
  }

  /** Turn an item into a local Inbox card, once. See docs/adr/item-state.md. */
  promoteItem(
    board: BoardKey,
    id: string,
    context?: string,
  ): Promise<{ card: Card; created: boolean } | undefined> {
    let result: { card: Card; created: boolean } | undefined;
    let refused = false;
    return this.enqueue(() => {
      const current = this.items.get(id);
      if (!current) return [];
      if (!this.isOpenBoard(board)) {
        refused = true;
        return [];
      }
      if (current.cardId !== undefined) {
        const existing = this.cards.get(current.cardId);
        if (existing) {
          result = { card: existing, created: false };
          return [];
        }
      }
      const now = new Date().toISOString();
      const card = buildPromotedCard(
        current,
        board,
        this.nextIdentifier(board),
        now,
        context,
      );
      this.cards.set(card.id, card);
      this.stageItem({ ...withState(current, "done"), cardId: card.id });
      result = { card, created: true };
      return [
        this.event("item_promoted", {
          cardId: card.id,
          toCol: "inbox",
          source: current.source,
          reason: `promoted from ${current.source}: ${current.title}`,
        }),
      ];
    }).then(() => {
      if (refused) throw new BoardUnavailableError(board);
      return result;
    });
  }

  listItems(): Item[] {
    return [...this.items.values()];
  }

  /** Apply a Linear poll result. See docs/adr/card-sync.md. */
  applyIssues(
    issues: SourceIssue[],
    syncedAt: string,
    opts: {
      partial?: boolean;
      source?: string;
      kind?: SourceKind;
      tracked?: TrackedRefresh;
    } = {},
  ): Promise<void> {
    return this.enqueue(() => {
      const src = opts.source ?? "linear";
      const current = new Map(
        [...this.cards.values()]
          .filter((c) => (c.source ?? "linear") === src)
          .map((c) => [c.issueId, c] as const),
      );
      const r = reconcile(
        issues,
        current,
        this.inFlightStarts,
        src,
        opts.tracked,
        Date.now(),
        this.pushesInFlight,
        (identifier) => this.boardForNewCard(src, identifier),
      );
      const applied: string[] = [];
      const syncedIn: string[] = [];
      for (const card of r.upserts) {
        const existing = this.cards.get(card.id);
        if (existing && (existing.source ?? "linear") !== src) {
          console.warn(
            `[store] skipped upsert of ${card.id} from source ${src}, id already owned by source ${existing.source ?? "linear"}.`,
          );
          continue;
        }
        const sameIdentifier = this.cards.get(card.identifier);
        if (
          sameIdentifier &&
          sameIdentifier.id !== card.id &&
          (sameIdentifier.source ?? "linear") !== src
        ) {
          console.warn(
            `[store] skipped upsert of ${card.id} from source ${src}, identifier ${card.identifier} is the id of a ${sameIdentifier.source ?? "linear"} card.`,
          );
          continue;
        }
        card.boardKey =
          existing?.boardKey ?? this.boardForNewCard(src, card.identifier);
        const displayOnly =
          existing != null && existing.groupId == null && isPastTodo(existing);
        if (
          !existing ||
          (!displayOnly && syncedFieldsChanged(existing, card))
        ) {
          syncedIn.push(card.id);
        }
        this.cards.set(card.id, card);
        applied.push(card.id);
      }
      for (const id of r.reappearedIds) {
        const card = this.cards.get(id);
        if (card) card.goneFromLinear = false;
      }
      if (opts.partial) {
        this.syncWarning = `${src} pull was truncated (pagination cap), removals skipped this cycle.`;
      } else {
        if ((opts.kind ?? "snapshot") === "snapshot") {
          for (const id of r.removeIds) this.removeCardRecord(id);
          for (const id of r.goneIds) {
            const card = this.cards.get(id);
            if (card) card.goneFromLinear = true;
          }
        }
        this.syncWarning = null;
      }
      this.syncedAt = syncedAt;
      this.syncUnreachable = false;
      return syncedIn.map((cardId) =>
        this.event("sync_in", {
          cardId,
          source: src,
          reason: "synced from " + src,
        }),
      );
    });
  }
}

export const store = new BoardStore();
