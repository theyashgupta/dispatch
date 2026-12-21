import type { ClaudeSession } from "../../shared/types.js";

export const CLAUDE_SESSION_TOUCH_MS = 60_000;

export function startOf(node: ClaudeSession): string {
  return node.startedAt ?? node.createdAt;
}

/** The conversation Resume should open. See docs/adr/session-fields.md. */
export function latestClaudeSession(
  nodes: ClaudeSession[] | undefined,
): ClaudeSession | undefined {
  let latest: ClaudeSession | undefined;
  for (const node of nodes ?? []) {
    if (node.missingAt != null) continue;
    if (latest === undefined || startOf(node) >= startOf(latest)) latest = node;
  }
  return latest;
}

/** Record activity for conversation `id`. See docs/adr/session-fields.md. */
export function touchClaudeSession(
  nodes: ClaudeSession[] | undefined,
  id: string,
  now: string,
): ClaudeSession[] | undefined {
  const current = nodes ?? [];
  const node = current.find((n) => n.id === id);
  const latest = latestClaudeSession(current);
  const stamp =
    latest !== undefined && latest.lastActiveAt > now
      ? latest.lastActiveAt
      : now;
  if (node === undefined)
    return [
      ...current,
      { id, createdAt: now, lastActiveAt: stamp, startedAt: now },
    ];
  if (
    latest?.id === id &&
    Date.parse(now) - Date.parse(node.lastActiveAt) < CLAUDE_SESSION_TOUCH_MS
  )
    return undefined;
  return current.map((n) => (n.id === id ? { ...n, lastActiveAt: stamp } : n));
}

/** Record a SessionStart for conversation `id`. See docs/adr/session-fields.md. */
export function startClaudeSession(
  nodes: ClaudeSession[] | undefined,
  id: string,
  now: string,
): ClaudeSession[] {
  const current = nodes ?? [];
  if (!current.some((n) => n.id === id))
    return [
      ...current,
      { id, createdAt: now, lastActiveAt: now, startedAt: now },
    ];
  return current.map((n) => {
    if (n.id !== id) return n;
    const restarted = { ...n, startedAt: now, lastActiveAt: now };
    delete restarted.missingAt;
    return restarted;
  });
}
