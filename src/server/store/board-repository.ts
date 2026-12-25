import type { EventEmitter } from "node:events";
import type { CardSearchResult } from "../../shared/search.js";
import type {
  AccountEventType,
  PushoverGap,
  ActivityEvent,
  ArchiveBoardResult,
  ArchivedGroup,
  Board,
  BoardPolicy,
  BudgetWarning,
  BoardKey,
  BoardPatch,
  BoardScope,
  BoardSnapshot,
  Card,
  CardNotice,
  Column,
  ColumnChange,
  CreateBoardResult,
  EventType,
  Item,
  LinearComment,
  NewBoard,
  LoopProgress,
  OrchestrationEvent,
  PrInfo,
  ProbeUnknown,
  Session,
  SessionFields,
  SessionMeters,
  SupervisorState,
  SupervisorStateReason,
  SettableItemState,
  SourceCursor,
  SourceIssue,
  SourceKind,
  StartError,
  TerminalError,
  TrackedRefresh,
  UnwindDestination,
  WorkflowState,
  SessionRuntime,
} from "../../shared/types.js";
import type { ChatRow, PushSubscriptionRow, QueueStore } from "./board-db.js";
import {
  store,
  type DeleteBoardResult,
  type MoveCardBoardResult,
  type ReservedSession,
  type StartedSessionFields,
} from "./board.store.js";

export {
  BoardUnavailableError,
  compareTodoOrder,
  redactArchivedGroup,
  redactCard,
  type DeleteBoardResult,
  type MoveCardBoardRefusal,
  type MoveCardBoardResult,
  type ReservedSession,
  type StartedSessionFields,
} from "./board.store.js";

export interface BoardRepository {
  messageQueue(): QueueStore;
  on: EventEmitter["on"];
  off: EventEmitter["off"];
  setHookTokenReleaser(
    release: (
      token: string,
      cardId: string,
      sessionId: string | undefined,
    ) => void,
  ): void;
  load(): Promise<void>;
  snapshot(board: BoardKey, opts?: { doneLimit?: number }): BoardSnapshot;
  wireItems(): Item[];
  setPollInterval(ms: number): void;
  setCleanupDelayDays(days: number): void;
  setArchiveRetentionDays(days: number): void;
  getArchiveRetentionDays(): number;
  setEditors(e: { code: boolean; cursor: boolean }): void;
  getSourceCursors(sourceId: string): Record<string, SourceCursor>;
  setSourceCursors(
    sourceId: string,
    cursors: Record<string, SourceCursor>,
  ): Promise<void>;
  setEnabledSources(ids: string[]): void;
  setPushoverMissing(names: readonly string[], now?: Date): void;
  pushoverMissing(): PushoverGap | null;
  setSyncUnreachable(flag: boolean): Promise<void>;
  trackedIssueIds(
    scope: BoardScope,
    sourceId: string,
    returnedIds: ReadonlySet<string>,
    limit?: number,
  ): string[];
  getCard(id: string): Card | undefined;
  membersOf(groupId: string): Card[];
  getWorkspaceFolders(board: BoardKey): {
    folders: string[];
    lastUsed: string | null;
  };
  searchCards(
    board: BoardKey,
    query: string,
    limit: number,
  ): { results: CardSearchResult[]; total: number };
  listEvents(
    board: BoardKey,
    cardId: string | null,
    limit: number,
  ): ActivityEvent[];
  listEventsSince(
    board: BoardKey,
    cardId: string | null,
    sinceId: number,
    limit: number,
  ): ActivityEvent[];
  setLoopProgress(
    cardId: string,
    progress: LoopProgress,
    force?: boolean,
  ): Promise<void>;
  appendOrchestrationEvent(
    e: Omit<OrchestrationEvent, "id">,
  ): OrchestrationEvent;
  listOrchestrationEvents(
    board: BoardKey,
    sinceId: number,
    limit: number,
  ): OrchestrationEvent[];
  listLatestOrchestrationEvents(
    board: BoardKey,
    limit: number,
  ): OrchestrationEvent[];
  addPushSubscription(sub: PushSubscriptionRow): boolean;
  removePushSubscription(endpoint: string): boolean;
  listPushSubscriptions(): PushSubscriptionRow[];
  listChats(): ChatRow[];
  getChat(id: string): ChatRow | undefined;
  putChat(row: ChatRow): Promise<void>;
  deleteChat(id: string): Promise<void>;
  setPushing(id: string, pushing: boolean): void;
  isStarting(id: string): boolean;
  beginStart(id: string): void;
  endStart(id: string): void;
  isCleaningUp(id: string): boolean;
  beginCleanup(id: string): void;
  endCleanup(id: string): void;
  isSyncing(id: string): boolean;
  beginSync(id: string): void;
  endSync(id: string): void;
  setProvisioning(
    id: string,
    step: string,
    intent?: Card["provisioningIntent"],
  ): Promise<void>;
  setExtraDirection(id: string, text: string): Promise<void>;
  setStartIntent(
    id: string,
    intent: NonNullable<Card["startIntent"]>,
  ): Promise<void>;
  setInboxDismissed(
    id: string,
    dismissed: boolean,
  ): Promise<"ok" | "unknown" | "not-in-inbox">;
  addWorkspaceFolder(board: BoardKey, path: string): Promise<void>;
  removeWorkspaceFolder(board: BoardKey, path: string): Promise<void>;
  setLastUsedFolder(board: BoardKey, path: string): Promise<void>;
  setCardWorkspace(
    id: string,
    workspace: { folder: string; repos: { path: string; base: string }[] },
  ): Promise<void>;
  setStatusReason(
    id: string,
    reason: string | null,
    expected?: string | null,
  ): Promise<void>;
  setSyncing(id: string, syncing: boolean): Promise<void>;
  mintHookChannel(
    id: string,
    token: string,
    sessionId?: string,
  ): Promise<string | undefined>;
  setClaudeSessionId(
    id: string,
    sessionId: string | undefined,
    sid: string,
  ): Promise<void>;
  startClaudeSession(
    id: string,
    sessionId: string | undefined,
    sid: string,
    at: string,
  ): Promise<void>;
  markClaudeSessionMissing(
    id: string,
    sessionId: string | undefined,
    sid: string,
    mode?: "parked",
  ): Promise<void>;
  setSessionAccount(
    id: string,
    sessionId: string,
    accountId: string,
  ): Promise<void>;
  markAccountStale(id: string, sessionId: string): Promise<void>;
  clearCodexStopPending(id: string, sessionId: string): Promise<void>;
  releaseCodexSession(id: string, sessionId: string): Promise<void>;
  prepareCodexSession(
    id: string,
    sessionId: string,
  ): Promise<Session | undefined>;
  rollbackCodexSession(
    id: string,
    previous: Session,
    stopPending: boolean,
  ): Promise<void>;
  setSessionRuntime(
    id: string,
    sessionId: string,
    runtime: SessionRuntime | undefined,
  ): Promise<void>;
  detachSessionTerminal(id: string, sessionId: string): Promise<void>;
  setSessionContextMax(
    id: string,
    sessionId: string,
    contextMax: number,
  ): Promise<void>;
  addSessionCost(
    id: string,
    sessionId: string,
    delta: number,
    contextMax?: number,
  ): Promise<void>;
  setSessionRewind(
    id: string,
    sessionId: string,
    state: NonNullable<Session["rewind"]>,
  ): Promise<void>;
  setSessionModelChoice(
    id: string,
    sessionId: string,
    choice: NonNullable<Session["modelChoice"]>,
  ): Promise<boolean>;
  setSessionLaunchVersion(
    id: string,
    sessionId: string,
    version: string,
    agentLabel?: string,
  ): Promise<boolean>;
  setSessionLaunchModel(
    id: string,
    sessionId: string,
    launched: NonNullable<Session["launchModel"]>,
  ): Promise<boolean>;
  reviveStreamSession(id: string, sessionId: string): Promise<boolean>;
  setTerminalMove(
    id: string,
    sessionId: string,
    terminalMove: Session["terminalMove"],
  ): Promise<void>;
  setPendingAccount(
    id: string,
    sessionId: string,
    accountId: string | undefined,
  ): Promise<void>;
  setAccountPinned(
    id: string,
    sessionId: string,
    pinned: boolean,
    opts?: { keepPending?: boolean },
  ): Promise<void>;
  clearPendingAccountsFor(accountId: string): Promise<void>;
  clearPendingAccountsExcept(
    accountId: string,
    opts?: {
      keepPinned?: boolean;
      keepSession?: (session: Session) => boolean;
    },
  ): Promise<void>;
  setOutputChanged(id: string, iso: string): Promise<void>;
  setPrsIfSession(id: string, session: string, prs: PrInfo[]): Promise<void>;
  setSessionMetersIfSession(
    id: string,
    session: string,
    meters: SessionMeters,
  ): Promise<boolean>;
  setSessionStateIfSession(
    id: string,
    sessionId: string,
    state: SupervisorState,
    reason?: SupervisorStateReason,
  ): Promise<boolean>;
  setTranscriptPath(
    id: string,
    sessionId: string,
    transcriptPath: string,
  ): Promise<void>;
  setPrsUnknownIfSession(
    id: string,
    session: string,
    unknown: ProbeUnknown | null,
  ): Promise<void>;
  markHookRouted(
    id: string,
    sessionId: string | undefined,
    iso: string,
  ): Promise<void>;
  clearHookChannel(id: string): Promise<void>;
  setStartWarning(id: string, warning: string): Promise<void>;
  setStartError(id: string, e: StartError): Promise<void>;
  attachExistingSession(
    id: string,
    sessionId: string | undefined,
    s: SessionFields,
  ): Promise<void>;
  setCodexView(
    id: string,
    sessionId: string,
    name: string,
    port: number,
  ): Promise<boolean>;
  setTtydPortIfSession(
    id: string,
    session: string,
    port: number,
  ): Promise<boolean>;
  recordTtydExit(session: string, e: TerminalError): Promise<void>;
  clearStaleTtydPort(id: string, sessionId: string | undefined): Promise<void>;
  markSessionLost(id: string, sessionId: string | undefined): Promise<void>;
  markSessionStopped(
    id: string,
    sessionId: string,
    tmuxSession?: string,
  ): Promise<boolean>;
  getDoneStopApplied(): boolean;
  setDoneStopApplied(): Promise<void>;
  unwindGroup(
    groupId: string,
    destination: UnwindDestination,
  ): Promise<{ ok: true; row: ArchivedGroup } | { ok: false; reason: string }>;
  restoreGroup(
    archiveId: string,
  ): Promise<
    { ok: true; card: Card } | { ok: false; status: 404 | 409; reason: string }
  >;
  deleteArchived(archiveId: string): Promise<boolean>;
  recordArchiveDeleteBlocked(archiveId: string, reason: string): Promise<void>;
  recordAccountEvent(
    type: AccountEventType,
    reason: string,
    cardId?: string | null,
  ): Promise<void>;
  recordSessionRelaunch(cardId: string, reason: string): Promise<void>;
  listArchive(board: BoardKey): ArchivedGroup[];
  getArchived(archiveId: string): ArchivedGroup | undefined;
  archiveDueForDelete(
    scope: BoardScope,
    now: number,
    retentionDays: number,
  ): ArchivedGroup[];
  switchActiveSession(cardId: string, sessionId: string): Promise<void>;
  reserveNewSession(
    cardId: string,
    identifier: string,
    inheritFrom?: string,
  ): Promise<ReservedSession | null>;
  rollbackReservedSession(cardId: string, sessionId: string): Promise<void>;
  setTerminalError(id: string, e: TerminalError): Promise<void>;
  applyMarker(
    id: string,
    sessionId: string | undefined,
    column: Column,
    statusReason: string | undefined,
    markerKey: string,
    eventType: Extract<EventType, "status_needs_input" | "status_agent_done">,
    opts?: {
      again?: boolean;
      notice?: CardNotice;
      when?: (card: Card) => boolean;
    },
  ): Promise<void>;
  clearNotice(id: string): Promise<void>;
  clearLastMarker(
    id: string,
    sessionId: string | undefined,
    restore?: string,
  ): Promise<void>;
  flipBack(
    id: string,
    sessionId: string | undefined,
    reason?: string,
    eventReason?: string,
  ): Promise<boolean>;
  setPendingWork(
    id: string,
    sessionId: string | undefined,
    value: NonNullable<Session["pendingWork"]> | undefined,
  ): Promise<void>;
  clearTurnStarted(id: string, sessionId: string): Promise<void>;
  setTurnStarted(
    id: string,
    sessionId: string,
    value: Session["turnStartedAt"],
  ): Promise<void>;
  setTurnEnded(
    id: string,
    sessionId: string | undefined,
    value: Session["turnEndedAt"],
  ): Promise<void>;
  listCards(scope: BoardScope): Card[];
  sessionsWithTmux(scope: BoardScope): {
    card: Card;
    session: Session & { tmuxSession: string };
  }[];
  sessionsDueForCleanup(
    scope: BoardScope,
    now: number,
  ): { card: Card; sessionId: string | undefined; dueAt: number }[];
  moveCardManual(
    id: string,
    column: Column,
    validate?: (card: Card) => Error | undefined,
  ): Promise<ColumnChange[]>;
  completeStart(
    id: string,
    sessionId: string | undefined,
    s: StartedSessionFields,
  ): Promise<void>;
  resumeSession(
    id: string,
    opts: { session: string; preserveStatus?: boolean },
    sessionId?: string,
  ): Promise<void>;
  clearResumeError(id: string): Promise<void>;
  markCardPaused(
    id: string,
    sessionId: string,
    mark: NonNullable<Card["paused"]>,
  ): Promise<boolean>;
  setPausedPids(id: string, pids: number[]): Promise<void>;
  clearCardPaused(
    id: string,
    failed?: NonNullable<Card["paused"]>,
    hasWork?: (card: Card) => boolean,
  ): Promise<void>;
  recordResumeFailure(
    id: string,
    sessionId?: string,
    reason?: string,
  ): Promise<void>;
  recordCleanupWarning(
    id: string,
    sessionId: string | undefined,
    warning: string,
  ): Promise<void>;
  finishCleanup(id: string, sessionId: string | undefined): Promise<void>;
  resetCard(id: string): Promise<void>;
  pruneStaleWarnedSessions(now: number): Promise<void>;
  recordCleanupBlocked(
    id: string,
    sessionId: string | undefined,
    blocked: { repo: string; count: number }[],
  ): Promise<void>;
  clearCleanupBlocked(id: string, sessionId: string | undefined): Promise<void>;
  clearCleanupDue(id: string, sessionId: string | undefined): Promise<void>;
  restoreCleanupDue(
    id: string,
    sessionId: string | undefined,
    dueAt: number,
  ): Promise<void>;
  noteCleanupWarning(
    id: string,
    sessionId: string | undefined,
    message: string,
  ): Promise<void>;
  listBoards(): Board[];
  getBoard(key: BoardKey): Board | undefined;
  createBoard(input: NewBoard): Promise<CreateBoardResult>;
  updateBoard(key: BoardKey, patch: BoardPatch): Promise<Board | undefined>;
  setBoardArchived(
    key: BoardKey,
    archived: boolean,
  ): Promise<ArchiveBoardResult>;
  moveCardToBoard(id: string, target: BoardKey): Promise<MoveCardBoardResult>;
  deleteBoard(
    key: BoardKey,
    cardIds?: readonly string[],
  ): Promise<DeleteBoardResult>;
  setBoardPolicy(
    key: BoardKey,
    policy: BoardPolicy,
  ): Promise<Board | undefined>;
  setBlockedBy(id: string, ids: string[]): Promise<void>;
  setBudgetWarning(id: string, warning: BudgetWarning | null): Promise<void>;
  setCardLaunch(id: string, launch: NonNullable<Card["launch"]>): Promise<void>;
  removeOrchestratorCards(): Promise<Card[]>;
  updateLocalCardText(
    id: string,
    patch: { title?: string; description?: string },
  ): Promise<boolean>;
  addLocalComment(id: string, comment: LinearComment): Promise<boolean>;
  createLocalCard(
    board: BoardKey,
    title: string,
    description: string,
  ): Promise<Card>;
  createGroupCard(
    board: BoardKey,
    title: string,
    memberIds: string[],
  ): Promise<{ ok: true; card: Card } | { ok: false; ineligibleIds: string[] }>;
  adoptLinearIdentity(
    id: string,
    adopted: {
      identifier: string;
      url: string;
      issueId: string;
      title: string;
      description: string;
    },
  ): Promise<void>;
  setLinearError(id: string, copy: string | null): Promise<void>;
  recordLinearPush(
    id: string,
    push: { fromCol: Column; toCol: Column } & (
      | { ok: true; state: WorkflowState }
      | { ok: false; copy: string }
    ),
  ): Promise<void>;
  recordSyncError(id: string, message: string): Promise<void>;
  upsertItems(
    source: string,
    incoming: readonly Item[],
    opts: { kind: SourceKind; partial?: boolean; fetchStartedAt?: number },
  ): Promise<{ inserted: number; updated: number; resolved: number }>;
  getItem(id: string): Item | undefined;
  setItemState(
    id: string,
    state: SettableItemState,
  ): Promise<"ok" | "unknown" | "promoted">;
  resolveItem(id: string, state: "merged" | "closed"): Promise<boolean>;
  snoozeItem(
    id: string,
    untilIso: string,
  ): Promise<"ok" | "unknown" | "promoted">;
  promoteItem(
    board: BoardKey,
    id: string,
    context?: string,
  ): Promise<{ card: Card; created: boolean } | undefined>;
  applyIssues(
    issues: SourceIssue[],
    syncedAt: string,
    opts?: {
      partial?: boolean;
      source?: string;
      kind?: SourceKind;
      tracked?: TrackedRefresh;
    },
  ): Promise<void>;
}

let current: BoardRepository = store;

export function setBoardRepository(repo: BoardRepository): void {
  current = repo;
}

/**
 * Build a repository that forwards every member read to the current target.
 *
 * @remarks Function members are bound to the current target so `this` is the target and the
 * private members of `BoardStore` keep working.
 */
function forwardingRepository(): BoardRepository {
  return new Proxy({} as BoardRepository, {
    get(_target, prop) {
      const value: unknown = Reflect.get(current, prop);
      return typeof value === "function"
        ? (value as () => unknown).bind(current)
        : value;
    },
  });
}

export const boardRepository = forwardingRepository();
