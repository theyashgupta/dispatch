import type { PrMergeInfo } from "./pr-merge.js";
import type { LimitSource, UsageThresholds } from "./usage-thresholds.js";

export type Column =
  | "todo"
  | "in_progress"
  | "needs_input"
  | "agent_done"
  | "in_review"
  | "parked"
  | "done"
  | "inbox";

export const COLUMNS: readonly Column[] = [
  "todo",
  "in_progress",
  "needs_input",
  "agent_done",
  "in_review",
  "parked",
  "done",
] as const;

export type EventType =
  | "sync_in"
  | "move_manual"
  | "move_auto"
  | "status_needs_input"
  | "status_agent_done"
  | "status_done"
  | "session_start"
  | "session_resume"
  | "session_relaunch"
  | "session_lost"
  | "session_failed"
  | "resume_failed"
  | "cleanup"
  | "local_created"
  | "sync_out"
  | "group_created"
  | "group_unwound"
  | "group_restored"
  | "archive_deleted"
  | "session_reset"
  | "item_promoted"
  | "linear_state_pushed"
  | "card_board_moved"
  | "board_deleted";

export interface ActivityEvent {
  id: number;
  cardId: string | null;
  type: EventType;
  fromCol: Column | null;
  toCol: Column | null;
  reason: string | null;
  source: string | null;
  ts: string;
  boardKey?: BoardKey;
  pausedPids?: number[];
  pausedAt?: string;
}

/** A pull request detected via `gh pr list`. See docs/adr/pr-probes.md. */
export interface PrInfo {
  number: number;
  url: string;
  title: string;
  state: "open" | "merged" | "closed";
  isDraft: boolean;
  ci: "pass" | "fail" | "pending" | null;
  /** The workspace repo folder BASENAME. See docs/adr/pr-probes.md. */
  repo: string;
}

export type ProbeFailureCategory =
  | "gh unavailable"
  | "repo path missing"
  | "gh not authenticated"
  | "gh repo not accessible"
  | "gh rate limited"
  | "gh pr list failed";

/**
 * A probe's "could not check" state for one signal. NON-SECRET: rides `snapshot()` UNREDACTED
 * exactly like `prs`/`hookRoutedAt`; the only thing that ever crosses the wire is
 * `category`, itself a closed `ProbeFailureCategory` enum, never the raw `gh` stderr
 * the log-once latch in `server/shared/git/gh.ts` already keeps content-free (T-04-04). Absence of this
 * field means the corresponding signal (`prs`) is trustworthy as-is: either it has
 * data or the last check confirmed it genuinely empty.
 * @remarks T-76-01 (Information Disclosure): `category` is typed as the fixed
 * `ProbeFailureCategory` union so no free-form failure text can ever be assigned to it.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export interface ProbeUnknown {
  category: ProbeFailureCategory;
  checkedAt?: string;
}

export const ITEM_STATES = [
  "unread",
  "read",
  "snoozed",
  "done",
  "dismissed",
] as const;
export type ItemState = (typeof ITEM_STATES)[number];
export type SettableItemState = Exclude<ItemState, "snoozed">;

export interface SourceCursor {
  cursor?: string;
  polledAt: string;
  origin?: string;
}

export interface Item {
  id: string;
  source: string;
  type: string;
  title: string;
  snippet: string;
  url?: string;
  createdAt: string;
  priority: number;
  state: ItemState;
  snoozedUntil?: string;
  meta: Record<string, string>;
  cardId?: string;
  autoResolved?: boolean;
}

export interface BudgetWarning {
  at: string;
  cost: number;
  budget: number;
  percent: number;
}

export interface CardNotice {
  key: string;
  repeat?: true;
}

export interface Card {
  id: string;
  boardKey: BoardKey;
  issueId: string;
  identifier: string;
  title: string;
  description: string | null;
  url?: string;
  project?: { id: string; name: string } | null;
  linearState?: LinearState | null;
  pendingState?: { id: string; at: string } | null;
  team?: LinearTeam;
  cycle?: number;
  assignee?: LinearAssignee;
  comments?: LinearComment[];
  commentCount?: number;
  lastCommentId?: string;
  priority: number;
  column: Column;
  updatedAt: string;
  columnSince?: string;
  goneFromLinear?: boolean;
  /** ISO timestamp stamped by moveCardManual. See docs/adr/inbox-promotion.md. */
  promotedAt?: string;

  workspacePath?: string;
  workspace?: { folder: string; repos: { path: string; base: string }[] };
  reviewPr?: {
    repo: string;
    number: number;
    url: string;
    head: string;
    base: string;
    repoPath?: string;
  };
  branch?: string;
  prs?: PrInfo[];
  prsUnknown?: ProbeUnknown;
  tmuxSession?: string;
  /** Per-session hook-auth secret. See docs/adr/board-secrets.md. */
  hookToken?: string;
  /**
   * ISO timestamp of the session's first authenticated hook event — the per-session latch that
   * routes status to the hooks channel under `statusChannel: "auto"`. NON-SECRET by explicit
   * decision: rides `snapshot()` unredacted (unlike `hookToken`). Cleared with the session fields
   * via the store's `clearHookToken` chokepoint, so a relaunch/resume starts hook-silent and
   * re-proves traffic.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  hookRoutedAt?: string;
  /**
   * Flat mirror of the active session's `claudeSessionId`, the conversation `claude --resume`
   * reopens. NON-SECRET by explicit decision: rides `snapshot()` UNREDACTED like `hookRoutedAt`.
   *
   * @remarks Its lifecycle deliberately does NOT follow the `clearHookToken` chokepoint:
   * markSessionLost and recordResumeFailure KEEP it, because the on-disk transcript outlives a dead
   * tmux session and a failed resume must be retryable. Only Done cleanup clears it.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  claudeSessionId?: string;
  ttydPort?: number;
  /**
   * All session records this card owns, in creation order. Absent (not `[]`) on a card that has
   * never carried session data. The six flat fields above (`tmuxSession`, `ttydPort`, `hookToken`,
   * `claudeSessionId`, `workspacePath`, `workspace`) are a PROJECTION of the session named by
   * `activeSessionId`, written only by the store's single `setActiveSession` chokepoint — never
   * assigned directly anywhere else. A card is never observable with `sessions` set and no
   * `activeSessionId`, nor with an `activeSessionId` naming a session absent from `sessions`.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  sessions?: Session[];
  claudeAccountId?: string;
  pendingClaudeAccountId?: string;
  terminalMove?: TerminalMove;
  accountPinned?: true;
  contextPercent?: number | null;
  model?: string | null;
  cost?: number | null;
  usage?: SessionMeters["usage"];
  state?: SupervisorState;
  stateReason?: SupervisorStateReason;
  stateSince?: string;
  transcriptPath?: string;
  sessionRuntime?: SessionRuntime;
  blockedBy?: string[];
  budgetWarning?: BudgetWarning;
  launch?: { playbook?: string; direction: string };
  /**
   * The id of this card's ACTIVE session within `sessions` — the one the six flat fields mirror.
   * Paired 1:1 with `sessions` being present; absent on a card that has never carried session
   * data. The store's `setActiveSession` chokepoint is the only writer of either field.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  activeSessionId?: string;
  /** Monotonic per-card counter. See docs/adr/session-fields.md. */
  nextSessionOrdinal?: number;
  /**
   * How many session records this card owns. NON-SECRET: rides `snapshot()`/`redactCard`
   * UNREDACTED, same policy class as `hookRoutedAt`/`claudeSessionId`/`prs` (an integer count
   * carries no credential and no pane content). ABSENT (never `1`) when the card owns zero or one
   * session record, the existing "absent means nothing to report" idiom `prs?` already
   * use, so a single-session card's rendered chip stays byte-identical to v2.9. An integer of 2 or
   * more otherwise. Counts every session record the card owns INCLUDING one whose session has been
   * marked lost — `markSessionLost` clears a record's fields in place and never deletes it (cleanup
   * is a later phase), so the multiplicity signal does not silently drop when a sibling dies.
   * Populated exclusively inside `redactCard`, the same chokepoint `sessionSummaries` uses, so it
   * has exactly one writer like every other session-projection field.
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  sessionCount?: number;
  /**
   * Per-session digest for the detail panel's switcher.
   *
   * @remarks NON-SECRET like `sessionCount`: built only by `redactCard` through a field pick, so
   * no credential or pane content rides along. Absent when the card owns no session record,
   * otherwise one entry per session ordered by `ordinal` (widened from two or more).
   * @see docs/ARCHITECTURE.md#session-projection-chokepoint
   */
  sessionSummaries?: SessionSummary[];
  loopProgress?: LoopProgress;
  sessionLost?: boolean;

  /** Normalized dedup key of the last consumed DISPATCH_STATUS marker. See docs/adr/status-marker.md. */
  lastMarker?: string;
  statusReason?: string;
  notice?: CardNotice;

  provisioningStep?: string | null;
  provisioningIntent?: {
    provider: "codex";
    newSession?: boolean;
    sessionId?: string;
  };
  startError?: StartError | null;
  startWarning?: string | null;
  outputChangedAt?: string;
  cleanupWarning?: string;
  cleanupBlocked?: { repo: string; count: number }[];
  /** Monotonic per-card counter. See docs/adr/cleanup-outcomes.md. */
  cleanupAttempt?: number;
  /**
   * Epoch-ms deferred-teardown schedule (`LIFE-02`). Set by `moveCardManual` on a genuine Done
   * arrival (`from !== "done"`) of a card that still holds a session or workspace; cleared on a
   * manual move back out of Done, by `finishCleanup`, by `recordCleanupWarning`, and by the
   * automatic scheduler before it dispatches a teardown. Absent on a card with no pending
   * schedule (never scheduled, already cleaned, or already cleared before a dispatch). MIRROR of
   * {@link Session.cleanupDueAt} for the ACTIVE session only — same active-session gate as
   * `cleanupWarning` above.
   * @see docs/ARCHITECTURE.md#cleanup-lifecycle
   */
  cleanupDueAt?: number;
  cleaningUp?: true;
  extraDirection?: string | null;
  terminalError?: TerminalError | null;
  resumeError?: string | null;
  paused?: {
    at: string;
    by: PausedBy;
    sessionId: string;
    pids: number[];
    reason?: string;
    swapMb?: number;
  } | null;

  syncing?: boolean;
  syncError?: string | null;
  linearError?: string | null;

  /** Originating ticket source. See docs/adr/card-sync.md. */
  source?: string;
  /** The playbook name and inbound value. See docs/adr/start-intent.md. */
  startIntent?: {
    playbook?: string;
    crossSessionInbound?: CrossSessionInbound;
  };
  inboxDismissedAt?: string;

  memberIds?: string[];
  groupId?: string;
  formerIdentifiers?: string[];
}

export interface RewindState {
  paginated?: boolean;
  ranges: {
    requestId: string;
    messageId: string;
    ids: string[];
    files: string[];
  }[];
  pending?: { cursor: string | null; from: number };
}

/**
 * A persisted session record — the entity a v3.0 card can hold N of. `NEW-21`'s projection
 * chokepoint mirrors the ACTIVE one of these (named by `Card.activeSessionId`) onto the six flat
 * fields still living on `Card`, written only by `BoardStore#setActiveSession`. This is a
 * DIFFERENT type from `SessionFields` below (the saga-input DTO passed into `completeStart`/
 * `attachExistingSession`) — do not unify, rename, or extend either to look like the other.
 * @see docs/ARCHITECTURE.md#session-projection-chokepoint
 */
export interface Session {
  rewind?: RewindState;
  provider?: string;
  /** A failed stop still needs its session id to verify the app-server process group. */
  codexStopPending?: boolean;
  agentLabel?: string;
  /** Opaque `randomUUID()` identity. See docs/adr/session-fields.md. */
  id: string;
  createdAt: string;
  updatedAt: string;
  tmuxSession?: string;
  ttydPort?: number;
  claudeAccountId?: string;
  pendingClaudeAccountId?: string;
  terminalMove?: TerminalMove;
  claudeAccountStale?: boolean;
  accountPinned?: boolean;
  /** Per-session hook-auth secret. See docs/adr/board-secrets.md. */
  hookToken?: string;
  claudeSessionId?: string;
  claudeSessions?: ClaudeSession[];
  workspacePath?: string;
  workspace?: { folder: string; repos: { path: string; base: string }[] };
  branch?: string;
  /**
   * ISO timestamp of THIS session's first authenticated hook event, same shape and NON-SECRET
   * policy class as {@link Card.hookRoutedAt}. Deliberately NOT one of the six flat fields
   * `setActiveSession` projects onto `Card` — routing it through that method's patch would let the
   * closing six-field re-derivation overwrite a sibling session's own value with the active
   * session's on any unrelated projection write.
   * @see docs/ARCHITECTURE.md#hooks-status-channel
   */
  hookRoutedAt?: string;
  lastMarker?: string;
  /** Non-secret ISO time so chat can hide work before the supervisor reports idle. */
  turnEndedAt?: string;
  turnStartedAt?: string;
  pendingWork?: {
    description: string;
    since: string;
    wakes: number;
    agents: number;
  };
  /**
   * Epoch-ms deferred-teardown schedule for THIS session, the per-session home of
   * {@link Card.cleanupDueAt} — which is now a MIRROR of the active session's value only, written
   * only when `resolvedId === card.activeSessionId`. Deliberately NOT one of the six flat fields
   * `setActiveSession` projects onto `Card`, same reasoning as {@link Session.hookRoutedAt}:
   * routing it through the patch would let one session's due time clobber a sibling's on any
   * unrelated projection write.
   * @see docs/ARCHITECTURE.md#cleanup-lifecycle
   */
  cleanupDueAt?: number;
  cleanupWarning?: string;
  cleanupBlocked?: { repo: string; count: number }[];
  cleanupAttempt?: number;
  prs?: PrInfo[];
  prsUnknown?: ProbeUnknown;
  /**
   * Id of the session THIS one was built on top of. Absent on a session that was not inherited.
   * Always names the DIRECT parent and is NEVER traversed transitively (decision `D-C`, depth 1).
   * Deliberately NOT one of the six flat fields `setActiveSession` projects onto `Card`, same
   * reasoning as {@link Session.hookRoutedAt}: routing lineage through the shared patch would let
   * an unrelated projection write on one session overwrite a sibling's parent. Never cleared when
   * the parent record is removed — the provenance fact stays true, only its rendering degrades.
   * @see docs/ARCHITECTURE.md#session-inheritance
   */
  builtFrom?: string;
  contextMax?: number;
  contextPercent?: number | null;
  model?: string | null;
  cost?: number | null;
  usage?: SessionMeters["usage"];
  metersAt?: string;
  state?: SupervisorState;
  stateReason?: SupervisorStateReason;
  stateSince?: string;
  transcriptPath?: string;
  runtime?: SessionRuntime;
  modelChoice?: { model?: string; effort?: string };
  launchVersion?: string;
  launchModel?: { model?: string; effort?: string };
}

export type SessionRuntime = "stream";

export type ResumeTarget =
  | {
      mode: "resume";
      sessionId: string;
      startedAt: string;
      replaced?: ResumeReplaced;
    }
  | { mode: "continue"; replaced?: ResumeReplaced };

export interface ResumeReplaced {
  storedId: string;
  reason: "newer-on-disk" | "no-conversation";
}

export interface ClaudeSession {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  missingAt?: string;
  startedAt?: string;
}

/**
 * Wire-only per-session digest, built by the store's `redactCard` chokepoint via a field pick.
 *
 * @remarks Never a spread, so a future `Session` field cannot widen it to carry a secret. `active`
 * is computed in the same pick from `Card.activeSessionId`, so the two cannot disagree within one
 * snapshot.
 * @see docs/ARCHITECTURE.md#session-projection-chokepoint
 */
export interface SessionSummary {
  turnEndedAt?: string;
  turnStartedAt?: string;
  agentLabel?: string;
  id: string;
  /** 1-indexed position among the card's sessions. See docs/adr/session-fields.md. */
  ordinal: number;
  lost: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  branch?: string;
  workspaceFolder?: string;
  lastMarker?: string;
  terminalMove?: TerminalMove;
  claudeAccountId?: string;
  claudeAccountStale?: boolean;
  cleanupBlocked?: { repo: string; count: number }[];
  prs?: PrInfo[];
  prsUnknown?: ProbeUnknown;
  /**
   * The DISPLAY ordinal of this entry's own parent — the same positional `ordinal` field on this
   * same type, NOT the monotonic `Card.nextSessionOrdinal` that produces the `-2`/`-3` branch
   * suffix. The two numbering schemes diverge after a cleanup; this one is positional on both
   * sides, so it renumbers consistently. Absent when this session was not inherited AND absent
   * when its recorded parent no longer resolves to a live session on the same card — same
   * absent-means-nothing-to-report idiom as `cleanupBlocked`/`prs` above.
   * @see docs/ARCHITECTURE.md#session-inheritance
   */
  parentOrdinal?: number;
  contextPercent?: number | null;
  model?: string | null;
  cost?: number | null;
  usage?: SessionMeters["usage"];
  state?: SupervisorState;
  stateReason?: SupervisorStateReason;
  stateSince?: string;
  transcriptPath?: string;
}

export interface TerminalError {
  variant: "spawn" | "died";
  stderr?: string;
}

export interface StartError {
  sessionId?: string;
  provider?: "codex";
  step: string;
  stderr: string;
  variant?: "config" | "branch-conflict" | "repl-timeout" | "generic";
  /** Set when the attempt that failed carried "start another session" intent. See docs/adr/start-intent.md. */
  newSession?: boolean;
}

export interface SessionFields {
  workspacePath: string;
  branch: string;
  tmuxSession?: string;
  ttydPort?: number;
  claudeAccountId?: string;
  accountPinned?: true;
}

/** Full board state. See docs/adr/board-secrets.md. */
export interface BoardSnapshot {
  cardCount?: number;
  ticketCount?: number;
  cards: Card[];
  boardKey: BoardKey;
  syncedAt: string | null;
  syncWarning?: string | null;
  syncUnreachable?: boolean;
  pollIntervalMs?: number;
  editors?: { code: boolean; cursor: boolean };
  workspaceFolders?: string[];
  lastUsed?: string | null;
  /**
   * Counts of TOP-LEVEL Done cards (`groupId == null`, matching what `Column` renders), computed
   * from the FULL in-memory set on every `snapshot()` call regardless of the Done window
   * (`BOARD-08`) — so the column badge and the Phase 81 awaiting/cleaned split stay truthful even
   * when `cards` carries only a page of Done. Absent only on a pre-this-plan reader that never
   * calls the windowed chokepoint (none exist).
   * @see docs/ARCHITECTURE.md#sse-transport
   */
  doneCounts?: { awaiting: number; cleaned: number; total: number };
  items?: Item[];
  enabledSources?: string[];
  pushoverMissing?: PushoverGap;
}

/** xterm `ITheme`-compatible named-color set. See docs/adr/terminal-theme.md. */
export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface TerminalThemeResponse {
  theme: TerminalTheme;
  fontWeight: number;
  cursorStyle: "block" | "underline" | "bar";
  cursorBlink: boolean;
}

export interface DiscoveredRepo {
  path: string;
  name: string;
  base: string;
}

export interface WorktreeRow {
  cardId: string;
  identifier: string;
  title: string;
  column: Column;
  sessionId: string;
  active: boolean;
  lost: boolean;
  workspacePath: string;
  branch: string | null;
  repos: string[];
  sizeKb: number | null;
  lastCommitAt: number | null;
  cleanupDueAt: number | null;
  blocked: { repo: string; count: number }[];
}

export interface WorkspacesInventory {
  folders: { path: string; repos: DiscoveredRepo[] }[];
  worktrees: WorktreeRow[];
  totalKb: number;
  unknownSizes: number;
}

export const ASK_LIMITS = { question: 2000, turns: 20, turnText: 8000 };

export interface AskTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AskRequest {
  question: string;
  history: AskTurn[];
}

export interface DirEntry {
  name: string;
  path: string;
  hasGit: boolean;
  hidden: boolean;
}

export interface DirListing {
  path: string;
  parent: string | null;
  entries: DirEntry[];
  readable: boolean;
}

/** Selected by `name`, never a client path. See docs/adr/playbook-selection.md. */
export interface Playbook {
  name: string;
  body: string;
  slug?: string;
  when?: string;
  tags?: string[];
}

export interface InvalidPlaybook {
  name: string;
  reason: string;
}

export interface VaultKeySummary {
  name: string;
  purpose: string;
  createdAt: string;
  updatedAt: string;
  filled: boolean;
  hasPrevious: boolean;
  usedBy?: string[];
}

export interface PlaybookPickerResponse {
  valid: Playbook[];
  invalid: InvalidPlaybook[];
  lastUsed: string | null;
}

export type StatusChannel = "hooks" | "pane" | "auto";

export const CROSS_SESSION_INBOUND_VALUES = [
  "accept",
  "hold",
  "refuse",
] as const;
export type CrossSessionInbound = (typeof CROSS_SESSION_INBOUND_VALUES)[number];
export const DEFAULT_CROSS_SESSION_INBOUND: CrossSessionInbound = "accept";

/** Per-binary presence result. See docs/adr/setup-checks.md. */
export interface PrerequisiteStatus {
  name: string;
  present: boolean;
  hint: string | null;
  installable: boolean;
  command: string | null;
}

export interface SetupChecks {
  prerequisites: PrerequisiteStatus[];
  node: PreflightReport["node"];
  storage: PreflightReport["storage"];
}

export interface SetupStatus extends SetupChecks {
  needsKey: boolean;
  onboardingDone: boolean;
}

export interface PreflightReport {
  binaries: PrerequisiteStatus[];
  node: { version: string; floor: string; ok: boolean };
  storage: { ok: boolean; path: string };
  platform: { os: "darwin" | "linux" | "other"; packageManager: string | null };
}

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

/** The on-demand Cloudflare Quick Tunnel's status. See docs/adr/board-secrets.md. */
export type TunnelState =
  | { status: "off" }
  | { status: "starting" }
  | { status: "on"; url: string; code: string }
  | { status: "error"; message: string }
  | { status: "binary-missing"; installHint: string };

export type PausedBy = "memory" | "user";

export interface MemorySample {
  at: string;
  freeMb: number;
  compressorMb: number;
  swapUsedMb: number;
  swapTotalMb: number;
  load1: number;
}

export type SystemMemory =
  | { supported: false }
  | { supported: true; sample: MemorySample; stale: boolean };

export type UpdateMode = "tell" | "idle" | "off";

export type UpdateOutcome = {
  from: string;
  to: string;
  requested?: string;
  at: string;
} & (
  | { ok: true }
  | {
      ok: false;
      error: "install-failed" | "start-failed";
      rolledBackTo?: string;
    }
);

export interface UpdateStatus {
  summary?: string | null;
  notesUrl?: string | null;
  lastAuto?: UpdateOutcome | null;
  updateAvailable: boolean;
  current: string;
  latest: string | null;
  installMode: "global" | "npx" | "local";
}

export type UpdateRunResult =
  | { ok: true; version: string }
  | { ok: false; command: string };

export type SourceKind = "snapshot" | "append";

export const DEFAULT_POLL_INTERVAL_MS = 60_000;

export type MappedColumn = Exclude<Column, "agent_done" | "inbox">;

export interface ColumnChange {
  id: string;
  fromCol: Column;
  toCol: Column;
}

export type TeamStateMap = Partial<Record<MappedColumn, string | null>>;

export type LinearStateMap = Record<string, TeamStateMap>;

export interface SourceConfig {
  apiKey: string;
  filters?: SourceFilters;
  enabled?: boolean;
  pollIntervalMs?: number;
  stateMap?: LinearStateMap;
}

export const GRANOLA_WINDOW_HOURS = [24, 48, 72, 168, 336] as const;
export const DEFAULT_GRANOLA_WINDOW_HOURS = 48;

export interface MeetingSourceConfig {
  enabled?: boolean;
  windowHours?: number;
}

export type CalendarMode = "macos" | "ical";

export const CALENDARS_MAX = 50;
export const CALENDAR_TITLE_MAX = 200;

export interface CalendarSourceConfig {
  enabled?: boolean;
  pollIntervalMs?: number;
  mode: CalendarMode;
  calendars?: string[];
}

export type CalendarErrorCode =
  | "calendar-denied"
  | "ical-url-missing"
  | "ical-url-invalid"
  | "ical-unreachable"
  | "ical-invalid"
  | "ical-too-large"
  | "timeout"
  | "failed"
  | "not-asked"
  | "restricted"
  | "write-only"
  | "prompt-timeout"
  | "read-timeout"
  | "calendars-missing"
  | "unknown";

export type CalendarPermission =
  | "granted"
  | "not-asked"
  | "restricted"
  | "denied"
  | "write-only"
  | "prompt-timeout"
  | "read-timeout"
  | "unknown";

export interface CalendarStatus {
  enabled: boolean;
  mode: CalendarMode;
  calendars: string[];
  icalFilled: boolean;
  permission: CalendarPermission;
  missingCalendars: string[];
  lastPolledAt?: string;
  lastError?: CalendarErrorCode;
  eventCount?: number;
}

export interface CalendarChoice {
  title: string;
  source: string;
  ignoredByDefault: boolean;
}

export type CalendarSettingsPatch = Partial<
  Pick<CalendarSourceConfig, "enabled" | "mode" | "calendars">
>;

export type GranolaCheckState =
  | "connected"
  | "needs-auth"
  | "failed"
  | "not-found"
  | "claude-missing"
  | "connector-unavailable";

export type GranolaCheckResult =
  | { state: "connected"; server: string }
  | { state: Exclude<GranolaCheckState, "connected">; server?: string };

export type GranolaError =
  | Exclude<GranolaCheckState, "connected">
  | "timeout"
  | "unreadable";

export interface GranolaStatus {
  enabled: boolean;
  windowHours: number;
  running: boolean;
  lastRunAt?: string;
  lastError?: GranolaError;
  lastCount?: number;
  polledAt?: string;
  server?: string;
}

export type SourceKeyError =
  | "rejected"
  | "unreachable"
  | "superseded"
  | "failed"
  | "sso-required"
  | "no-credential";

export interface SourceConnection {
  configured: boolean;
  connected: boolean;
  account?: string;
  via?: "vault" | "gh";
  enabled?: boolean;
  error?: Exclude<SourceKeyError, "superseded" | "failed" | "no-credential">;
  ssoUrl?: string;
}

export type SourceCardStatus =
  | { kind: "checking" }
  | { kind: "disconnected" }
  | { kind: "connected"; account?: string }
  | { kind: "error"; message: string }
  | { kind: "soon" }
  | { kind: "off" };

export type ItemSourceConfig = Pick<SourceConfig, "enabled" | "pollIntervalMs">;

export type ItemSourceId = "github";

export interface SourceCredential {
  token: string;
  via: "vault" | "gh";
  key?: string;
}

export type PrCheckState = "pass" | "pending" | "fail";

export interface PrCheck {
  name: string;
  state: PrCheckState;
  url?: string;
}

export interface PrFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  patchTruncated: boolean;
}

export interface PrDetail {
  title: string;
  url: string;
  author: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  body: string;
  base: string;
  head: string;
  headSha: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: PrFile[];
  filesTruncated: boolean;
  checksTruncated: boolean;
  checks: PrCheck[];
  reviewCommentCount: number;
  merge?: PrMergeInfo;
}

/** Contents of ~/.dispatch/config.json. See docs/adr/config-defaults.md. */
export interface Config {
  linearApiKey: string;
  port?: number;
  pollIntervalMs?: number;
  repoPaths?: string[];
  baseBranches?: string[];
  workspaceRoot?: string;
  statusChannel?: StatusChannel;
  crossSessionInbound?: CrossSessionInbound;
  sources?: {
    linear?: SourceConfig;
    github?: ItemSourceConfig;
    meeting?: MeetingSourceConfig;
    calendar?: CalendarSourceConfig;
  };
  updateCheck?: boolean;
  updateMode?: UpdateMode;
  linearSyncViaClaude?: boolean;
  lastUsedPlaybook?: string;
  cleanupDelayDays?: number;
  archiveRetentionDays?: number;
  chatIdleStopMinutes?: number;
  chatProcessCap?: number;
  /** Extra CLI arguments passed to `claude`. See docs/adr/config-defaults.md. */
  claudeArgs?: string;
  activeClaudeAccountId?: string;
  claudeAccounts?: Partial<ClaudeAccountsSettings>;
  usageThresholds?: UsageThresholds;
  terminal?: TerminalAppearance;
  profile?: UserProfile;
  onboardingDone?: boolean;
}

export interface UserProfile {
  name?: string;
  email?: string;
  handles?: string[];
  role?: string;
  brief?: string;
}

export interface TerminalAppearance {
  background: string;
  foreground: string;
  cursor: string;
  fontFamily: string;
  fontSize: number;
}

export const DEFAULT_CLAUDE_ACCOUNT_ID = "default";

export const MAX_LOGIN_CODE_LEN = 512;

type SessionTokens = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
};
type SessionPermission = "ask" | "acceptEdits" | "plan" | "skip";

export interface SessionUsage {
  model: string | null;
  effort: string | null;
  contextUsed: number | null;
  contextMax: number | null;
  costUsd: number | null;
  windows: { label: string; percent: number; resetsAt: string | null }[];
  tokens: SessionTokens | null;
  permissionMode: SessionPermission | null;
  branch: string | null;
  folder: string | null;
  startedAt: string | null;
}

export interface ClaudeUsageWindow {
  kind: string;
  label: string;
  percent: number;
  resetsAt: string | null;
  isActive: boolean;
  periodStart: string | null;
  periodEnd: string | null;
}

export type ClaudeUsageStatus =
  | "ok"
  | "stale"
  | "unavailable"
  | "rate-limited"
  | "error";

export interface ClaudeUsageSnapshot {
  status: ClaudeUsageStatus;
  windows: ClaudeUsageWindow[];
  fetchedAt: string | null;
  error?: string;
  loginExpiresAt?: string;
}

export interface ClaudeAccountSummary {
  renewal?: "running" | "stuck";
  id: string;
  displayName: string;
  label?: string;
  orgName: string;
  subscriptionType: string;
  isDefault: boolean;
  managedDefault?: boolean;
  lastLoginAt?: string;
  usage: ClaudeUsageSnapshot;
  position: number;
  state: ChainAccountState;
  buckets: ChainBucket[];
  limitedUntil: string | null;
  limitSource?: LimitSource;
  inUse: boolean;
  folderMissing?: true;
}

export interface ClaudeAccountIdentity {
  id: string;
  email: string;
}

export type SessionTurnState = "idle" | "busy" | "limit" | "unknown";

export type ApplyChoice = "none" | "idle" | "all";

export interface TerminalMove {
  accountId: string;
  phase: "available" | "waiting" | "recovering";
  /** Recovery still needs the original account after the shell switches. */
  previousAccountId?: string;
  /** A late ready pane now belongs to the original account. Do not exit it again. */
  resumeAttempted?: boolean;
  launchModel?: Session["launchModel"];
}

export interface SessionRef {
  cardId: string;
  sessionId: string;
}

export type ContinueAction = "available" | "usage-unknown";

export interface AccountSessionEntry extends SessionRef {
  cardTitle: string;
  accountId: string;
  turn: SessionTurnState;
  stale: boolean;
  pendingAccountId?: string;
  continueAction?: ContinueAction;
  pinned: boolean;
}

export type SwitchableSession = Pick<AccountSessionEntry, "accountId" | "turn">;

export interface AccountApplyResult {
  moved: SessionRef[];
  queued: SessionRef[];
  skipped: (SessionRef & { reason: string })[];
}

export interface AccountSwitchResponse extends AccountApplyResult {
  activeId: string;
}

export type ClaudeLoginView =
  | { state: "idle" }
  | { state: "starting"; accountId: string }
  | { state: "awaiting-code"; accountId: string; url: string }
  | { state: "finishing"; accountId: string }
  | { state: "done"; account: ClaudeAccountSummary }
  | { state: "error"; message: string };

export interface ClaudeAccountsSettings {
  autoMove: boolean;
  thresholdPercent: number;
  minDwellMinutes: number;
  hysteresisPercent: number;
}

export const DEFAULT_CLAUDE_ACCOUNTS_SETTINGS: ClaudeAccountsSettings = {
  autoMove: false,
  thresholdPercent: 100,
  minDwellMinutes: 15,
  hysteresisPercent: 10,
};

export const CLAUDE_ACCOUNTS_BOUNDS = {
  thresholdPercent: { min: 50, max: 100 },
  minDwellMinutes: { min: 0, max: 240 },
  hysteresisPercent: { min: 0, max: 50 },
} as const;

export type ChainAccountState =
  | "available"
  | "near-limit"
  | "limited"
  | "login-expired"
  | "needs-login"
  | "shadowed-by-home"
  | "unknown";

export interface ChainBucket {
  kind: string;
  percent: number;
  resetsAt: string | null;
}

export interface ChainAccountEntry {
  state: ChainAccountState;
  buckets: ChainBucket[];
  limitedUntil: string | null;
  limitSource?: LimitSource;
  fetchedAt?: string | null;
  rejectedReads?: number;
}

export interface ChainExhaustedRecord {
  since: string;
  earliestResetAt: string | null;
}

export interface ChainMove {
  at: string;
  from: string;
  to: string;
  reason: string;
}

export interface ChainView {
  settings: ClaudeAccountsSettings;
  exhausted: ChainExhaustedRecord | null;
  history: ChainMove[];
  inUseSince: string | null;
}

export interface ChainStateFile {
  accounts: Record<string, ChainAccountEntry>;
  inUseSince: string | null;
  exhausted: ChainExhaustedRecord | null;
  moves: ChainMove[];
  loginExpiryNotified: Record<string, string>;
}

/** The filter selection for a source. See docs/adr/source-filters.md. */
export interface SourceFilters {
  assignees: string[];
  projects: string[];
  teams: string[];
  currentCycle: boolean;
  includeActive: boolean;
}

export const DEFAULT_FILTERS: SourceFilters = {
  assignees: [],
  projects: [],
  teams: [],
  currentCycle: false,
  includeActive: false,
};

export const DEFAULT_CLEANUP_DELAY_DAYS = 7;

export const DEFAULT_ARCHIVE_RETENTION_DAYS = 30;

export const ARCHIVE_RETENTION_MAX_DAYS = 365;

export const DEFAULT_CLAUDE_ARGS = "--dangerously-skip-permissions";

export const MAX_ATTACHMENTS = 10;

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const ATTACHMENT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export type FilterDimension = "assignees" | "projects" | "teams" | "cycle";

export interface FilterOption {
  id: string;
  label: string;
}

export interface FilterCapabilities {
  dimensions: FilterDimension[];
}

export interface SourceIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
  description: string | null;
  priority: number;
  updatedAt: string;
  project: { id: string; name: string } | null;
  state: LinearState | null;
  team?: LinearTeam;
  cycle?: number;
  assignee?: LinearAssignee;
  comments?: LinearComment[];
}

export interface TrackedRefresh {
  issues: SourceIssue[];
  requested: ReadonlySet<string>;
}

export interface LinearState {
  id?: string;
  name: string;
  type: string;
  color?: string;
}

export interface WorkflowState extends LinearState {
  id: string;
  position: number;
}

export interface WorkflowTeam extends LinearTeam {
  states: WorkflowState[];
}

export interface LinearWorkflow {
  viewerId: string;
  teams: WorkflowTeam[];
}

export interface NewLinearIssue {
  teamId: string;
  title: string;
  description: string | null;
  token: string;
  stateId?: string;
  priority?: number;
}

export interface CreatedLinearIssue {
  created: boolean;
  issue: {
    id: string;
    identifier: string;
    url: string;
    title: string;
    description: string;
  };
}

export interface LinearComment {
  id: string;
  body: string;
  createdAt: string;
  author: string;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface LinearAssignee {
  id: string;
  name: string;
}

export interface ReconcileResult {
  upserts: Card[];
  removeIds: string[];
  goneIds: string[];
  reappearedIds: string[];
}

export type UnwindDestination = "todo" | "inbox";

/** One archived group. See docs/adr/group-restore.md. */
export interface ArchivedGroup {
  id: string;
  identifier: string;
  title: string;
  archivedAt: string;
  destination: UnwindDestination;
  card: Card;
  members: { id: string; identifier: string }[];
  deleteBlocked?: string;
  boardKey?: BoardKey;
}

export interface ArchivedGroupSummary {
  id: string;
  identifier: string;
  title: string;
  archivedAt: string;
  destination: UnwindDestination;
  members: { id: string; identifier: string }[];
  deleteBlocked?: string;
}

export type BoardKey = string & { readonly __brand: "BoardKey" };

export type BoardScope = BoardKey | "*";

export type ProviderResult<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string; message?: string; ssoUrl?: string };

export interface BoardWorkspaceRepo {
  path: string;
  baseBranch: string | null;
  checkCommand: string;
}

export interface BoardPolicy {
  concurrencyCap: number;
  loopModel: string | null;
  handoffPercent: number;
  handoffHardPercent: number;
  usageLimit: "wait" | "stop";
  budgetPerGroup: number | null;
  budgetWarnPercent: number;
  supervisor: "on" | "off";
  groupPlaybook: string | null;
  crossSessionInbound: CrossSessionInbound | null;
  memoryFloorMb: number;
  swapCeilingMb: number;
  sessionRuntime: "tmux" | "stream";
  repoHooks?: boolean;
  defaultAccountId: string | null;
}

export interface Board {
  key: BoardKey;
  name: string;
  workspaceRoot: string | null;
  repositories: BoardWorkspaceRepo[];
  linearTeamKeys: string[];
  lastUsedFolder: string | null;
  policy: BoardPolicy;
  createdAt: string;
  archived: boolean;
}

export type NewBoard = Pick<
  Board,
  "key" | "name" | "workspaceRoot" | "repositories" | "linearTeamKeys"
>;

export type BoardPatch = Partial<
  Pick<Board, "name" | "workspaceRoot" | "repositories" | "linearTeamKeys">
>;

export interface BoardList {
  boards: Board[];
  knownLinearTeamKeys: string[];
}

export interface BoardDeletePreview {
  key: BoardKey;
  name: string;
  cardCount: number;
  workspaceFolders: string[];
  linearTeamKeys: string[];
}

export interface BoardDeleteResult {
  key: BoardKey;
  deletedCards: number;
  removedFolders: string[];
}

export interface BoardCount {
  key: BoardKey;
  running: number;
  archiveBlockers: number;
  openGroups: number;
  attention: number;
  loops: { groupId: string; percent: number | null }[];
}

export interface BoardCounts {
  counts: BoardCount[];
  at: string;
}

export type CreateBoardResult =
  | { ok: true; board: Board }
  | { ok: false; reason: "invalid-key" | "reserved-key" }
  | { ok: false; reason: "duplicate-key"; boardName: string }
  | { ok: false; reason: "key-in-use"; source: string };

export type ArchiveBoardResult =
  | { ok: true; board: Board }
  | { ok: false; reason: "default-board" | "unknown-board" };

export type AccountEventType =
  | "account_moved"
  | "account_login_changed"
  | "account_login_failed"
  | "account_failover"
  | "account_return"
  | "account_chain_exhausted"
  | "account_login_expiring"
  | "account_change_dropped";

export type AccountActivityEvent = Omit<ActivityEvent, "type"> & {
  type: AccountEventType;
};

export type LoopUnitStatus =
  | "not started"
  | "in progress"
  | "built, awaiting /ship"
  | "shipped"
  | "blocked"
  | "unknown";

export interface LoopPhase {
  number: number;
  name: string;
  gate: "pass" | "fail" | "pending";
  attempts: number;
  passedAt: string | null;
  retryBudget?: number | null;
}

export interface LoopUnit {
  number: number;
  ticket: string | null;
  title: string;
  status: LoopUnitStatus;
  statusText: string;
  branch: string | null;
  commit: string | null;
  prdPath: string | null;
  phaseTotal: number | null;
  phases: LoopPhase[];
}

export interface LoopEngine {
  active: boolean;
  iteration: number | null;
  sessionId: string | null;
  handoffPending: boolean;
  startedAt: string | null;
  closed: boolean;
  keptOpen?: boolean;
  closedReason?: "promise" | "close_loop" | "done_marker" | "manual";
}

export interface LoopGate {
  unit: number;
  phase: number;
  result: "pass" | "fail";
  at: string;
}

export interface LoopSummary {
  unitsDone: number;
  unitsTotal: number;
  currentUnit: number | null;
  currentPhase: { number: number; name: string } | null;
  lastGate: LoopGate | null;
}

export interface LoopProgress {
  slug: string;
  roadmapFile: string;
  units: LoopUnit[];
  engine: LoopEngine | null;
  completion: "not_started" | "running" | "complete";
  summary: LoopSummary;
  warnings: string[];
  readAt: string;
  prdFile?: string;
}

export const ORCHESTRATION_EVENT_KINDS = [
  "supervisor_state",
  "supervisor_action",
  "pr_state",
  "machine_wake",
] as const;

export type OrchestrationEventKind = (typeof ORCHESTRATION_EVENT_KINDS)[number];

export type SupervisorState =
  | "working"
  | "idle"
  | "needs_input"
  | "permission_prompt"
  | "handoff_ready"
  | "roadmap_complete"
  | "usage_limit_dialog"
  | "usage_limit_wait"
  | "api_error"
  | "stale"
  | "frozen"
  | "lost"
  | "shell_prompt"
  | "paused"
  | "released"
  | "stopped";

export type SupervisorStateReason =
  | "usage_stop"
  | "budget"
  | "stop_session"
  | "supervisor_gave_up"
  | "resume_failed"
  | "turn_lost";

export interface OrchestrationEvent {
  id: number;
  boardKey: BoardKey;
  cardId: string | null;
  sessionId: string | null;
  kind: OrchestrationEventKind;
  data: Record<string, unknown>;
  ts: string;
}

export interface SessionMeters {
  contextPercent: number | null;
  model: string | null;
  cost: number | null;
  usage: { fiveHourPercent: number | null; sevenDayPercent: number | null };
}

export interface OrchestrationSummary {
  concurrencyCap: number | null;
  runningLoops: number;
  groups: {
    cardId: string;
    groupId: string;
    cost: number;
    budget: number | null;
  }[];
}

export type EnvPresence = "unset" | "empty" | "filled";

export interface PushoverGap {
  names: string[];
  since: string;
}

export interface CodexUsageWindow {
  usedPercent: number;
  resetsAt: number | null;
  windowDurationMins?: number | null;
}

export interface CodexAccount {
  state: "ready" | "not-installed" | "too-old" | "not-logged-in" | "error";
  version: string | null;
  failureKind?: string;
  maskedEmail?: string;
  plan?: string;
  usage?: {
    weekly?: CodexUsageWindow;
    session?: CodexUsageWindow;
    atLimit: boolean | null;
  };
}
