import path from "node:path";

export function worktreePath(workspacePath: string, repoPath: string): string {
  return path.join(workspacePath, path.basename(repoPath));
}
