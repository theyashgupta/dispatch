export interface LiveChat {
  id: string;
  busy: boolean;
  idleSince: number;
}

/** The live chats that were idle for at least `idleMs`. See docs/adr/chat-admission.md. */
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

export function oldestIdleChat(live: readonly LiveChat[]): string | undefined {
  return idleChatsToStop(live, Number.POSITIVE_INFINITY, 0)[0];
}
