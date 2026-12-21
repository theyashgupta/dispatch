import { formatCount } from "../../../../shared/format-count.js";
import type { BoardWorkspaceRepo } from "../../../../shared/types.js";

export type CountKind = "running" | "openGroups" | "attention";

export function countLabel(kind: CountKind, n: number): string | null {
  if (n === 0) return null;
  switch (kind) {
    case "running":
      return `${formatCount(n)} running`;
    case "openGroups":
      return n === 1 ? "1 open group" : `${formatCount(n)} open groups`;
    case "attention":
      return n === 1 ? "1 needs attention" : `${formatCount(n)} need attention`;
  }
}

export function repositoryCountLabel(n: number): string {
  return n === 1 ? "1 repository" : `${formatCount(n)} repositories`;
}

export function repositoryNames(
  repositories: readonly Pick<BoardWorkspaceRepo, "path">[],
): string {
  return repositories
    .map((repo) => repo.path.replace(/\/+$/, "").split("/").pop() ?? "")
    .filter((name) => name !== "")
    .join(", ");
}
