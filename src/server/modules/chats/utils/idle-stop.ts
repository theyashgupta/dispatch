export interface LiveChat {
  id: string;
  busy: boolean;
  idleSince: number;
}

/**
 * The live chats that were idle for at least `idleMs`, the oldest first.
 *
 * @remarks A busy chat has a running turn, an open request, a held message or a send in flight, so it never stops.
 */
export function idleChatsToStop(
  live: readonly LiveChat[],
  now: number,
  idleMs: number,
): string[] {
  return live
    .filter((c) => !c.busy && now - c.idleSince >= idleMs)
    .sort((a, b) => a.idleSince - b.idleSince)
    .map((c) => c.id);
}

/**
 * The live chat that was idle the longest, or undefined when each live chat is busy.
 */
export function oldestIdleChat(live: readonly LiveChat[]): string | undefined {
  return idleChatsToStop(live, Number.POSITIVE_INFINITY, 0)[0];
}
