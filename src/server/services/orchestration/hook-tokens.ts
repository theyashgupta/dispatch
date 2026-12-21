import { randomBytes } from "node:crypto";
import { boardRepository as store } from "../../store/board-repository.js";

export interface HookTokenEntry {
  cardId: string;
  sessionId: string;
}

const tokensByValue = new Map<string, HookTokenEntry>();

const dropListeners: ((entry: HookTokenEntry) => void)[] = [];

/** Register a listener for each token that stops resolving. See docs/adr/hook-channels.md. */
export function onHookTokenDropped(
  listener: (entry: HookTokenEntry) => void,
): void {
  dropListeners.push(listener);
}

/** Generate a fresh 256-bit hex token. See docs/adr/hook-channels.md. */
export function newHookTokenValue(): string {
  return randomBytes(32).toString("hex");
}

/** Register a token against the `{cardId, sessionId}` pair. See docs/adr/hook-channels.md. */
export function registerHookToken(
  token: string,
  cardId: string,
  sessionId: string,
  previousToken?: string,
): void {
  if (previousToken) unregisterHookToken(previousToken);
  const owned = store
    .getCard(cardId)
    ?.sessions?.some((s) => s.id === sessionId);
  if (!owned) {
    console.error(
      `[hooks] refusing session registration for card ${cardId}: session ${sessionId} not found`,
    );
    return;
  }
  tokensByValue.set(token, { cardId, sessionId });
}

/** Drop a cleared token from the registry. See docs/adr/hook-channels.md. */
export function unregisterHookToken(token: string): void {
  const entry = tokensByValue.get(token);
  if (!entry) return;
  tokensByValue.delete(token);
  for (const listener of dropListeners) listener(entry);
}

/**
 * Resolve a presented token to its `{cardId, sessionId}` pair, or undefined for an unknown
 * token. The token IS the hook route's auth: card AND session identity derive exclusively from
 * this lookup, never from ids claimed in a request body — a body-claimed session id is never
 * trusted either, matching the existing card-identity policy. Never logs.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
export function resolveHookToken(token: string): HookTokenEntry | undefined {
  return tokensByValue.get(token);
}
