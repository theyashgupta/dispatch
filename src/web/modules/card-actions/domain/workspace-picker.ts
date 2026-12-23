import type { DiscoveredRepo } from "../../../../shared/types.js";
import type { RepoChoice } from "./start-request.js";

/**
 * Pick the folder that is selected for the picker.
 *
 * @remarks Keeps the chosen folder while it is registered, else the longest registered folder that is `preferred` or holds it, else the remembered folder, else the first one.
 */
export function resolveFolder(
  folders: readonly string[],
  lastUsed: string | null,
  chosen: string | null,
  preferred: string | null = null,
): string | null {
  if (chosen !== null && folders.includes(chosen)) return chosen;
  if (preferred !== null) {
    const holders = folders
      .filter((f) => f === preferred || preferred.startsWith(f + "/"))
      .sort((a, b) => b.length - a.length);
    if (holders[0] !== undefined) return holders[0];
  }
  return lastUsed !== null && folders.includes(lastUsed)
    ? lastUsed
    : (folders[0] ?? null);
}

export type WorkspaceRepo = DiscoveredRepo & { outsideFolder?: boolean };

export function isRepoChecked(
  toggles: Readonly<Record<string, boolean>>,
  path: string,
  defaultChecked = true,
): boolean {
  return toggles[path] ?? defaultChecked;
}

/** Other folders contribute only context the user has already seen or selected. */
export function reviewRepoRows(
  folder: readonly DiscoveredRepo[],
  others: readonly DiscoveredRepo[],
  toggles: Readonly<Record<string, boolean>>,
) {
  const rows = new Map<string, WorkspaceRepo>(
    folder.map((repo) => [repo.path, repo]),
  );
  for (const repo of others) {
    if (Object.hasOwn(toggles, repo.path) && !rows.has(repo.path)) {
      rows.set(repo.path, { ...repo, outsideFolder: true });
    }
  }
  return {
    repos: [...rows.values()],
    missingRepos: Object.keys(toggles).filter(
      (path) => toggles[path] && !rows.has(path),
    ),
  };
}

export function chosenRepos(
  repos: readonly DiscoveredRepo[] | null,
  toggles: Readonly<Record<string, boolean>>,
  bases: Readonly<Record<string, string>>,
  defaultChecked = true,
): RepoChoice[] {
  return (repos ?? [])
    .filter((r) => isRepoChecked(toggles, r.path, defaultChecked))
    .map((r) => ({ path: r.path, base: bases[r.path] ?? r.base }));
}

/**
 * The path of the repository in the folder that is a clone of the reviewed repository.
 *
 * @remarks `clones` comes from the server, which matches each repository by its origin. When the folder holds two clones, the kept one wins, else the first.
 */
export function pinnedRepoPath(
  repos: readonly DiscoveredRepo[] | null,
  clones: readonly string[] | null,
  kept: string | null,
): string | null {
  if (repos === null || clones === null) return null;
  const matches = repos.filter((r) => clones.includes(r.path));
  return matches.find((r) => r.path === kept)?.path ?? matches[0]?.path ?? null;
}

export function initialRepos(repos: readonly RepoChoice[]) {
  return {
    toggles: Object.fromEntries(repos.map((r) => [r.path, true])),
    bases: Object.fromEntries(repos.map((r) => [r.path, r.base])),
  };
}
