import type {
  ListedSession,
  WatchdogDeps,
} from "../modules/card-status/index.js";

export interface WatchdogWorld {
  lists: Map<string, ListedSession[] | null>;
  pids: Map<string, number[]> | null;
  table: Map<number, number[]> | null;
  text: Map<string, string>;
  prompt: Map<string, boolean>;
  folderOf: Map<string, string>;
  calls: {
    lists: string[];
    panePids: number;
    table: number;
    captures: string[];
    prompts: string[];
  };
}

/** Name the folder that holds the list of one session, and the entry of the session in it. */
export function listWorkerIn(
  world: WatchdogWorld,
  folder: string,
  tmux: string,
  entry: Omit<ListedSession, "pid">,
  pid = 5000 + world.lists.size,
): void {
  world.pids?.set(tmux, [pid - 1]);
  world.table?.set(pid - 1, [pid]);
  const list = world.lists.get(folder) ?? [];
  list.push({ ...entry, pid });
  world.lists.set(folder, list);
}

/**
 * Fake reads for the watchdog: a list for each folder, pane pids, a process table and pane text.
 *
 * @remarks Each read counts its calls. A pane that no `text` or `prompt` entry names reads as empty.
 */
export function fakeWatchdogDeps(): {
  deps: WatchdogDeps;
  world: WatchdogWorld;
} {
  const world: WatchdogWorld = {
    lists: new Map(),
    pids: new Map(),
    table: new Map(),
    text: new Map(),
    prompt: new Map(),
    folderOf: new Map(),
    calls: { lists: [], panePids: 0, table: 0, captures: [], prompts: [] },
  };
  const deps: WatchdogDeps = {
    configDirOf: (cardId, sessionId) =>
      world.folderOf.get(sessionId) ??
      world.folderOf.get(cardId) ??
      "/folder-a",
    readList: (dir) => {
      world.calls.lists.push(dir);
      return Promise.resolve(world.lists.has(dir) ? world.lists.get(dir)! : []);
    },
    panePids: () => {
      world.calls.panePids += 1;
      return Promise.resolve(world.pids);
    },
    processTable: () => {
      world.calls.table += 1;
      return Promise.resolve(world.table);
    },
    capture: (target) => {
      world.calls.captures.push(target);
      return Promise.resolve(world.text.get(target) ?? "");
    },
    atPrompt: (tmux) => {
      world.calls.prompts.push(tmux);
      return Promise.resolve(world.prompt.get(tmux) ?? false);
    },
  };
  return { deps, world };
}
