interface Ordered {
  id: string;
  lastMessageAt: string;
  pinnedAt?: string;
}

/**
 * The chats in list order: pinned chats first, the newest pin first, then the others, the newest message first.
 *
 * @remarks A pinned chat sorts on its pin time only, so a new message never moves it among the pins.
 * The id breaks a tie, so two equal times keep one order on each read.
 */
export function chatOrder<T extends Ordered>(chats: readonly T[]): T[] {
  return [...chats].sort((a, b) => {
    if ((a.pinnedAt === undefined) !== (b.pinnedAt === undefined)) {
      return a.pinnedAt === undefined ? 1 : -1;
    }
    const time =
      a.pinnedAt !== undefined && b.pinnedAt !== undefined
        ? b.pinnedAt.localeCompare(a.pinnedAt)
        : b.lastMessageAt.localeCompare(a.lastMessageAt);
    return time !== 0 ? time : a.id.localeCompare(b.id);
  });
}
