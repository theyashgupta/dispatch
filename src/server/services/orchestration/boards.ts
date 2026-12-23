import fsp from "node:fs/promises";
import path from "node:path";
import {
  ALL_BOARDS,
  DEFAULT_BOARD_KEY,
  DEFAULT_CHECK_COMMAND,
  defaultBoardPolicy,
  deriveBoardKey,
  identifierPrefix,
  isReservedBoardKey,
  parseBoardKey,
} from "../../../shared/board-key.js";
import { isBlockerDone } from "../../../shared/blocked-by.js";
import { BOARD_NAME_MAX } from "../../../shared/orchestrator-limits.js";
import { buildAttentionQueue } from "../../../shared/attention-queue.js";
import { loopView } from "../../../shared/loop-view.js";
import {
  hasAnyRunningSession,
  hasBoardLiveSession,
  hasRunningSession,
  hasLoopProgress,
  isActiveCard,
} from "../../../shared/running-group.js";
import type {
  Board,
  BoardCount,
  BoardCounts,
  BoardKey,
  BoardList,
  BoardPolicy,
  BoardWorkspaceRepo,
  Card,
  Column,
  CrossSessionInbound,
} from "../../../shared/types.js";
import {
  BoardUnavailableError,
  redactCard,
  boardRepository as store,
} from "../../store/board-repository.js";
import { boardWorkspace } from "../domain/board-workspace.js";
import { hasControlByte } from "../../shared/utils/index.js";
import {
  BoardConflictError,
  BoardNotFoundError,
  BoardValidationError,
} from "../../shared/errors/index.js";
import {
  getOrchestrationConfig,
  updateWorkspaceRoot,
} from "../../shared/config/index.js";
import {
  getWorkflow,
  noteWorkflowFailure,
  workflowFailedRecently,
} from "./linear-outbound.js";
import { restatRepos, validateFolder } from "./workspaces.js";
import { isKnownAccount } from "../../modules/accounts/index.js";

const COPY = {
  "invalid-key":
    "Use 2 to 6 capital letters or digits, starting with a letter.",
  "reserved-key": "LOCAL and GROUP are reserved.",
  "missing-name": "Enter a name.",
  "invalid-name": "Use a name of at most 100 characters on one line.",
  "folder-missing": "This folder does not exist.",
  "no-repositories":
    "This board has no repository. Add one in the board settings.",
  "no-workspaces-root": "Set the Dispatch workspaces root in Settings.",
  "no-free-key": "No free key for this name. Enter a key in Advanced.",
  "git-init-failed": "Dispatch could not make the repository.",
} as const;

type StaticBoardVariant = keyof typeof COPY;

type LinearTeamKeyReader = () => Promise<string[] | null>;

interface NewBoardInput {
  key?: string;
  name: string;
  workspaceRoot?: string;
  repositories: BoardWorkspaceRepo[];
  linearTeamKeys: string[];
}

interface BoardUpdateInput {
  name?: string;
  workspaceRoot?: string;
  repositories?: BoardWorkspaceRepo[];
  linearTeamKeys?: string[];
}

export function isStaticBoardVariant(
  variant: string,
): variant is StaticBoardVariant {
  return variant in COPY;
}

export function boardRefusal(
  variant: StaticBoardVariant,
  details?: Record<string, unknown>,
): BoardValidationError {
  return new BoardValidationError(variant, COPY[variant], details);
}

/**
 * Resolve the optional board of a request to a copy of its board.
 *
 * @remarks Absent means the default board, and an unknown key throws the typed 404
 * `unknown-board`. An archived board resolves, so reads work, and a create goes through {@link
 * resolveBoardForCreate}. The copy keeps a caller from changing the live store entry.
 */
export function resolveBoard(key: BoardKey | undefined): Board {
  const board = store.getBoard(key ?? DEFAULT_BOARD_KEY);
  if (!board) throw new BoardNotFoundError("unknown-board");
  return structuredClone(board);
}

export function resolveOpenBoard(key: BoardKey): Board {
  const board = resolveBoard(key);
  if (board.archived) throw new BoardNotFoundError("unknown-board");
  return board;
}

export function resolveBoardForCreate(key: BoardKey | undefined): Board {
  const board = resolveBoard(key);
  if (board.archived) throw new BoardConflictError("board-archived");
  return board;
}

/**
 * Turn the store's create refusal into the typed error of the same cause.
 *
 * @remarks The store throws `BoardUnavailableError` when a board is archived or gone between the
 * resolve and the write. Any other error comes back unchanged for the caller to throw.
 */
export function mapBoardUnavailable(err: unknown): unknown {
  if (!(err instanceof BoardUnavailableError)) return err;
  return store.getBoard(err.board)
    ? new BoardConflictError("board-archived")
    : new BoardNotFoundError("unknown-board");
}

export const isLiveSessionCard = hasRunningSession;

export function isRunningCard(card: Card): boolean {
  return (
    isActiveCard(card) || (card.column !== "done" && store.isStarting(card.id))
  );
}

export function engineClosed(card: Card): boolean {
  const engine = card.loopProgress?.engine;
  return engine != null && (!engine.active || engine.closed);
}

/** The number of loops that hold a cap slot on a board. See docs/adr/start-capacity.md. */
export function runningLoops(board: BoardKey, exceptId?: string): number {
  return store
    .listCards(board)
    .filter(
      (c) =>
        (c.source === "group" || c.launch !== undefined) &&
        c.id !== exceptId &&
        c.column !== "agent_done" &&
        !engineClosed(c) &&
        isRunningCard(c),
    ).length;
}

let capChain: Promise<unknown> = Promise.resolve();

/** Run `fn` after every earlier cap-locked call has settled. See docs/adr/start-capacity.md. */
export function withCapLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = capChain.then(fn);
  capChain = run.catch(() => undefined);
  return run;
}

export function dependencyDone(id: string): boolean {
  return isBlockerDone(store.getCard(id));
}

interface CardListFilters {
  column?: Column;
  source?: string;
  hasSession?: boolean;
  text?: string;
}

/**
 * The cards of one board that match the filters.
 *
 * @remarks Each card passes through `redactCard`, so no `hookToken` or session record leaves. A
 * missing filter matches every card. `total` counts the matches.
 */
export function listBoardCards(
  board: BoardKey,
  filters: CardListFilters,
): { cards: Card[]; total: number } {
  const cards = store
    .listCards(board)
    .filter(
      (card) =>
        (filters.column === undefined || card.column === filters.column) &&
        (filters.source === undefined ||
          (card.source ?? "linear") === filters.source) &&
        (filters.hasSession === undefined ||
          hasSession(card) === filters.hasSession) &&
        (filters.text === undefined || matchesText(card, filters.text)),
    )
    .map(redactCard);
  return { cards, total: cards.length };
}

function matchesText(card: Card, text: string): boolean {
  const needle = text.toLowerCase();
  return (
    card.title.toLowerCase().includes(needle) ||
    [card.identifier, ...(card.formerIdentifiers ?? [])].some((id) =>
      id.toLowerCase().includes(needle),
    )
  );
}

function hasSession(card: Card): boolean {
  return (card.sessions?.length ?? 0) > 0 || card.tmuxSession != null;
}

export function boardCounts(): BoardCounts {
  const now = new Date();
  const byKey = new Map<BoardKey, BoardCount>(
    store.listBoards().map((board) => [
      board.key,
      {
        key: board.key,
        running: 0,
        archiveBlockers: activeSessionCount(board.key),
        openGroups: 0,
        attention: 0,
        loops: [],
      },
    ]),
  );
  const cardsByKey = new Map<BoardKey, Card[]>();
  for (const card of store.listCards(ALL_BOARDS)) {
    const key = card.boardKey ?? DEFAULT_BOARD_KEY;
    const count = byKey.get(key);
    if (!count) continue;
    const list = cardsByKey.get(key);
    if (list === undefined) cardsByKey.set(key, [card]);
    else list.push(card);
    if (hasBoardLiveSession(card)) count.running += 1;
    if (card.source === "group" && card.column !== "done") {
      count.openGroups += 1;
    }
    if (card.source === "group" && isRunningCard(card)) {
      count.loops.push({
        groupId: card.identifier,
        percent: hasLoopProgress(card)
          ? loopView(card.loopProgress, {}).percent
          : null,
      });
    }
  }
  for (const count of byKey.values()) {
    count.loops.sort((a, b) =>
      a.groupId.localeCompare(b.groupId, undefined, { numeric: true }),
    );
    count.attention = buildAttentionQueue({
      boardKey: count.key,
      cards: cardsByKey.get(count.key) ?? [],
      pushoverMissing: store.pushoverMissing(),
      now,
    }).length;
  }
  return { counts: [...byKey.values()], at: now.toISOString() };
}

function activeSessionCount(key: BoardKey): number {
  return store
    .listCards(key)
    .filter(
      (card) =>
        hasAnyRunningSession(card) ||
        card.provisioningStep != null ||
        store.isStarting(card.id),
    ).length;
}

/** The board as the API shows it. See docs/adr/board-metadata.md. */
function viewOf(board: Board): Board {
  const view = structuredClone(board);
  if (board.key !== DEFAULT_BOARD_KEY) return view;
  const { folders, lastUsed } = store.getWorkspaceFolders(board.key);
  const workspace = boardWorkspace(
    board,
    getOrchestrationConfig()?.workspaceRoot,
    folders,
  );
  view.workspaceRoot =
    workspace.workspaceRoot && path.resolve(workspace.workspaceRoot);
  view.repositories = workspace.repositories;
  view.lastUsedFolder = lastUsed;
  return view;
}

/**
 * The Linear team keys, from the workflow read the Linear routes share.
 *
 * @remarks Answers null when Linear is off, with no log line. A failed read answers null with one
 * log line and is remembered for 60 s, so a list or create never waits on a dead Linear twice. A
 * cached workflow wins over that memory, so a Linear that recovered is used at once.
 */
async function readLinearTeamKeys(): Promise<string[] | null> {
  if (workflowFailedRecently()) return null;
  const result = await getWorkflow();
  if (result.ok) {
    return result.workflow.teams.map((team) => team.key);
  }
  if (result.status === 502) {
    console.warn("boards: Linear team keys skipped:", result.error);
    noteWorkflowFailure();
  }
  return null;
}

function linearCardPrefixes(): string[] {
  const prefixes = new Set<string>();
  for (const card of store.listCards(ALL_BOARDS)) {
    if ((card.source ?? "linear") !== "linear") continue;
    prefixes.add(identifierPrefix(card.identifier));
  }
  return [...prefixes];
}

export async function listBoards(
  readTeamKeys: LinearTeamKeyReader = readLinearTeamKeys,
): Promise<BoardList> {
  const known = new Set(linearCardPrefixes());
  for (const key of (await readTeamKeys()) ?? []) known.add(key);
  return {
    boards: store.listBoards().map(viewOf),
    knownLinearTeamKeys: [...known].sort(),
  };
}

export function getBoard(key: BoardKey): Board {
  return viewOf(resolveBoard(key));
}

/**
 * Store a board policy.
 *
 * @remarks An omitted `groupPlaybook`, `crossSessionInbound`, `memoryFloorMb`, `swapCeilingMb`,
 * `budgetWarnPercent`, `sessionRuntime` or `defaultAccountId` keeps the stored value, and an
 * explicit null clears the playbook, the inbound value or the default account. A default account
 * that is not registered is refused, so the board never saves a pointer that is gone at once.
 */
export async function setBoardPolicy(
  key: BoardKey,
  policy: Omit<
    BoardPolicy,
    | "groupPlaybook"
    | "crossSessionInbound"
    | "memoryFloorMb"
    | "swapCeilingMb"
    | "budgetWarnPercent"
    | "sessionRuntime"
    | "repoHooks"
    | "defaultAccountId"
  > & {
    groupPlaybook?: string | null | undefined;
    crossSessionInbound?: CrossSessionInbound | null | undefined;
    memoryFloorMb?: number | undefined;
    swapCeilingMb?: number | undefined;
    budgetWarnPercent?: number | undefined;
    sessionRuntime?: BoardPolicy["sessionRuntime"] | undefined;
    repoHooks?: boolean | undefined;
    defaultAccountId?: string | null | undefined;
  },
): Promise<Board> {
  if (
    policy.defaultAccountId != null &&
    !(await isKnownAccount(policy.defaultAccountId))
  ) {
    throw new BoardValidationError(
      "unknown-defaultAccountId",
      "That Claude account is not in Dispatch. Pick another account.",
    );
  }
  const stored = store.getBoard(key)?.policy;
  const defaults = defaultBoardPolicy(key);
  const groupPlaybook =
    policy.groupPlaybook === undefined
      ? (stored?.groupPlaybook ?? null)
      : policy.groupPlaybook;
  const crossSessionInbound =
    policy.crossSessionInbound === undefined
      ? (stored?.crossSessionInbound ?? null)
      : policy.crossSessionInbound;
  const board = await store.setBoardPolicy(key, {
    ...policy,
    groupPlaybook,
    crossSessionInbound,
    memoryFloorMb:
      policy.memoryFloorMb ?? stored?.memoryFloorMb ?? defaults.memoryFloorMb,
    swapCeilingMb:
      policy.swapCeilingMb ?? stored?.swapCeilingMb ?? defaults.swapCeilingMb,
    repoHooks:
      policy.repoHooks ?? stored?.repoHooks ?? defaults.repoHooks ?? false,
    sessionRuntime:
      policy.sessionRuntime ??
      stored?.sessionRuntime ??
      defaults.sessionRuntime,
    budgetWarnPercent:
      policy.budgetWarnPercent ??
      stored?.budgetWarnPercent ??
      defaults.budgetWarnPercent,
    defaultAccountId:
      policy.defaultAccountId === undefined
        ? (stored?.defaultAccountId ?? null)
        : policy.defaultAccountId,
  });
  if (!board) throw new BoardNotFoundError("unknown-board");
  return viewOf(board);
}

/** True when a folder can be a repository of the board. See docs/adr/board-metadata.md. */
export async function isBoardRepository(
  board: BoardKey,
  folder: string,
): Promise<boolean> {
  return board === DEFAULT_BOARD_KEY
    ? (await validateFolder(folder)) === "ok"
    : restatRepos([{ path: folder, base: "" }]);
}

async function assertRepositories(
  board: BoardKey,
  repositories: readonly BoardWorkspaceRepo[],
): Promise<void> {
  for (const repo of repositories) {
    if (!(await isBoardRepository(board, repo.path))) {
      throw boardRefusal("folder-missing", {
        field: "repositories",
        path: repo.path,
      });
    }
  }
}

async function assertSessionsFolder(workspaceRoot: string): Promise<void> {
  if ((await validateFolder(workspaceRoot)) !== "ok") {
    throw boardRefusal("folder-missing", { field: "workspaceRoot" });
  }
}

/** Create a board. See docs/adr/board-metadata.md. */
export async function createBoard(
  input: NewBoardInput,
  readTeamKeys: LinearTeamKeyReader = readLinearTeamKeys,
): Promise<Board> {
  const name = checkedName(input.name);
  let explicitKey: BoardKey | null = null;
  if (input.key !== undefined) {
    explicitKey = parseBoardKey(input.key);
    if (explicitKey === null) throw boardRefusal("invalid-key");
    if (isReservedBoardKey(explicitKey)) throw boardRefusal("reserved-key");
  }
  const folder = await sessionsFolderFor(input.workspaceRoot);
  const write = (key: BoardKey, adopt: boolean) =>
    writeBoard(key, name, input, folder, adopt);
  if (explicitKey !== null) {
    await assertRepositories(explicitKey, input.repositories);
    return createWithKey(explicitKey, input, readTeamKeys, (k) =>
      write(k, true),
    );
  }
  return createWithDerivedKey(name, input, await readTeamKeys(), (k) =>
    write(k, false),
  );
}

function hasLineBreak(text: string): boolean {
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code === 0x0a || (code >= 0x80 && code <= 0x9f)) return true;
    if (code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

function checkedName(raw: string): string {
  const name = raw.trim();
  if (name === "") throw boardRefusal("missing-name");
  if (
    name.length > BOARD_NAME_MAX ||
    hasControlByte(name) ||
    hasLineBreak(name)
  ) {
    throw boardRefusal("invalid-name");
  }
  return name;
}

type SessionsFolder =
  | { kind: "given"; path: string }
  | { kind: "default"; root: string };

type BoardWrite = Promise<
  | Awaited<ReturnType<typeof store.createBoard>>
  | { ok: false; reason: "folder-exists" }
>;

type StoreRefusal = Exclude<Awaited<BoardWrite>, { ok: true }>;

async function sessionsFolderFor(
  workspaceRoot: string | undefined,
): Promise<SessionsFolder> {
  if (workspaceRoot !== undefined) {
    await assertSessionsFolder(workspaceRoot);
    return { kind: "given", path: workspaceRoot };
  }
  const defaultRoot = getOrchestrationConfig()?.workspaceRoot;
  if (!defaultRoot) throw boardRefusal("no-workspaces-root");
  return { kind: "default", root: path.resolve(defaultRoot) };
}

async function createWithKey(
  key: BoardKey,
  input: NewBoardInput,
  readTeamKeys: LinearTeamKeyReader,
  write: (key: BoardKey) => BoardWrite,
): Promise<Board> {
  const teamKeys = await readTeamKeys();
  const existing = store.getBoard(key);
  if (existing) throw duplicateKey(existing.name, deriveFor(key, teamKeys));
  if (teamKeys?.includes(key)) throw linearTeamKey(key);
  assertTeamKeysFree(input.linearTeamKeys);
  const result = await write(key);
  if (result.ok) return viewOf(result.board);
  throw refusalFor(result, key, teamKeys);
}

const DERIVED_KEY_TRIES = 3;

async function createWithDerivedKey(
  name: string,
  input: NewBoardInput,
  teamKeys: readonly string[] | null,
  write: (key: BoardKey) => BoardWrite,
): Promise<Board> {
  const taken = takenKeys(teamKeys);
  let key = nextFreeKey(name, taken);
  await assertRepositories(key, input.repositories);
  assertTeamKeysFree(input.linearTeamKeys);
  for (let attempt = 1; ; attempt++) {
    const result = await write(key);
    if (result.ok) return viewOf(result.board);
    const retry =
      (result.reason === "duplicate-key" ||
        result.reason === "key-in-use" ||
        result.reason === "folder-exists") &&
      attempt < DERIVED_KEY_TRIES;
    if (!retry) throw refusalFor(result, key, teamKeys);
    taken.add(key);
    key = nextFreeKey(name, taken);
  }
}

function nextFreeKey(name: string, taken: ReadonlySet<string>): BoardKey {
  const key = deriveBoardKey(name, taken);
  if (key === null) throw boardRefusal("no-free-key");
  return key;
}

async function writeBoard(
  key: BoardKey,
  name: string,
  input: NewBoardInput,
  folder: SessionsFolder,
  adopt: boolean,
): BoardWrite {
  const workspaceRoot =
    folder.kind === "given" ? folder.path : path.join(folder.root, key);
  let made = false;
  if (folder.kind === "default") {
    await fsp.mkdir(folder.root, { recursive: true });
    try {
      await fsp.mkdir(workspaceRoot);
      made = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if (!adopt) return { ok: false, reason: "folder-exists" };
      if (!(await fsp.stat(workspaceRoot)).isDirectory()) {
        throw boardRefusal("folder-missing", { field: "workspaceRoot" });
      }
    }
  }
  const result = await store.createBoard({
    key,
    name,
    workspaceRoot,
    repositories: input.repositories,
    linearTeamKeys: input.linearTeamKeys,
  });
  if (!result.ok && made) {
    await fsp.rmdir(workspaceRoot).catch(() => undefined);
  }
  return result;
}

function refusalFor(
  result: StoreRefusal,
  key: BoardKey,
  teamKeys: readonly string[] | null,
): BoardValidationError {
  switch (result.reason) {
    case "invalid-key":
    case "reserved-key":
      return boardRefusal(result.reason);
    case "duplicate-key":
      return duplicateKey(result.boardName, deriveFor(key, teamKeys));
    case "key-in-use":
      return linearTeamKey(key);
    case "folder-exists":
      return boardRefusal("no-free-key");
  }
}

export function repositoryEntry(
  path: string,
  baseBranch: string | null,
): BoardWorkspaceRepo {
  return { path, baseBranch, checkCommand: DEFAULT_CHECK_COMMAND };
}

function takenKeys(teamKeys: readonly string[] | null): Set<string> {
  return new Set([
    ...store.listBoards().map((b) => b.key),
    ...linearCardPrefixes(),
    ...(teamKeys ?? []),
  ]);
}

function deriveFor(
  key: string,
  teamKeys: readonly string[] | null,
): BoardKey | null {
  return deriveBoardKey(key, takenKeys(teamKeys));
}

function duplicateKey(
  boardName: string,
  suggestion: BoardKey | null,
): BoardValidationError {
  return new BoardValidationError(
    "duplicate-key",
    `Board ${boardName} uses this key.`,
    suggestion === null ? undefined : { suggestion },
  );
}

function assertTeamKeysFree(keys: readonly string[], board?: Board): void {
  for (const teamKey of keys) {
    if (board?.linearTeamKeys.includes(teamKey)) continue;
    const owner = store
      .listBoards()
      .find((other) => other.linearTeamKeys.includes(teamKey));
    if (owner) {
      throw new BoardValidationError(
        "team-key-taken",
        `Board ${owner.name} lists Linear team ${teamKey}.`,
      );
    }
  }
}

function linearTeamKey(key: string): BoardValidationError {
  return new BoardValidationError(
    "linear-team-key",
    `Linear team ${key} uses this key.`,
  );
}

/** Default board folders omit the base branch and check command. See docs/adr/board-metadata.md. */
export async function updateBoard(
  key: BoardKey,
  patch: BoardUpdateInput,
  onlyCheckRepository?: string,
): Promise<Board> {
  const board = resolveBoard(key);
  const isDefault = key === DEFAULT_BOARD_KEY;
  const name = patch.name === undefined ? undefined : checkedName(patch.name);
  const unchangedRoot =
    isDefault && patch.workspaceRoot === viewOf(board).workspaceRoot;
  if (patch.workspaceRoot !== undefined && !unchangedRoot) {
    await assertSessionsFolder(patch.workspaceRoot);
  }
  if (patch.repositories !== undefined) {
    await assertRepositories(
      key,
      onlyCheckRepository === undefined
        ? patch.repositories
        : patch.repositories.filter(
            (repo) => repo.path === onlyCheckRepository,
          ),
    );
  }
  if (patch.linearTeamKeys !== undefined) {
    assertTeamKeysFree(patch.linearTeamKeys, board);
  }

  if (isDefault) {
    if (patch.workspaceRoot !== undefined) {
      updateWorkspaceRoot(patch.workspaceRoot);
    }
    if (patch.repositories !== undefined) {
      await syncDefaultFolders(patch.repositories.map((repo) => repo.path));
    }
  }
  const updated = await store.updateBoard(key, {
    name,
    linearTeamKeys: patch.linearTeamKeys,
    workspaceRoot: patch.workspaceRoot,
    repositories: patch.repositories,
  });
  if (!updated) throw new BoardNotFoundError("unknown-board");
  return viewOf(updated);
}

async function syncDefaultFolders(paths: readonly string[]): Promise<void> {
  const wanted = new Set(paths);
  const current = [...store.getWorkspaceFolders(DEFAULT_BOARD_KEY).folders];
  for (const folder of current) {
    if (!wanted.has(folder)) {
      await store.removeWorkspaceFolder(DEFAULT_BOARD_KEY, folder);
    }
  }
  for (const folder of paths) {
    if (!current.includes(folder)) {
      await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, folder);
    }
  }
}

export async function archiveBoard(key: BoardKey): Promise<Board> {
  resolveBoard(key);
  if (key === DEFAULT_BOARD_KEY) throw new BoardConflictError("default-board");
  assertNoSessionsRunning(key);
  return setArchived(key, true);
}

export function assertNoSessionsRunning(key: BoardKey): void {
  const running = activeSessionCount(key);
  if (running > 0) {
    throw new BoardConflictError(
      "sessions-running",
      `Stop the ${running} running ${running === 1 ? "session" : "sessions"} first.`,
      { running },
    );
  }
}

const deletingBoards = new Set<BoardKey>();

export function isBoardDeleting(key: BoardKey | undefined): boolean {
  return key !== undefined && deletingBoards.has(key);
}

export function assertBoardNotDeleting(key: BoardKey | undefined): void {
  if (isBoardDeleting(key)) {
    throw new BoardConflictError(
      "board-deleting",
      "Wait until the delete of this board is complete.",
    );
  }
}

/** Mark deletion before the first wait to exclude new starts and restores. See docs/adr/board-removal.md. */
export async function whileBoardDeleting<T>(
  key: BoardKey,
  work: () => Promise<T>,
): Promise<T> {
  assertBoardNotDeleting(key);
  deletingBoards.add(key);
  try {
    return await work();
  } finally {
    deletingBoards.delete(key);
  }
}

export function restoreBoard(key: BoardKey): Promise<Board> {
  resolveBoard(key);
  assertBoardNotDeleting(key);
  return setArchived(key, false);
}

async function setArchived(key: BoardKey, archived: boolean): Promise<Board> {
  const result = await store.setBoardArchived(key, archived);
  if (result.ok) return viewOf(result.board);
  throw result.reason === "default-board"
    ? new BoardConflictError("default-board")
    : new BoardNotFoundError("unknown-board");
}
