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

/** Tell whether a repo is ticked: an untouched repo takes `defaultChecked`, which is on for a start. */
export function isRepoChecked(
  toggles: Readonly<Record<string, boolean>>,
  path: string,
  defaultChecked = true,
): boolean {
  return toggles[path] ?? defaultChecked;
}

/** Return the ticked repos with their base branch, in discovery order. */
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
 * The path of the repository in the folder that is a clone of the reviewed repository, or null.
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
