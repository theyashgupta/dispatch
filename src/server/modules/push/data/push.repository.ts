import type { PushSubscriptionRow } from "../../../store/board-db.js";
import { boardRepository } from "../../../store/board-repository.js";

export type { PushSubscriptionRow };

/**
 * Store one push subscription row.
 *
 * @returns false when the store is at its subscription cap.
 */
export function addSubscription(sub: PushSubscriptionRow): boolean {
  return boardRepository.addPushSubscription(sub);
}

/**
 * Remove the push subscription row of one endpoint.
 *
 * @returns false when no row had that endpoint.
 */
export function removeSubscription(endpoint: string): boolean {
  return boardRepository.removePushSubscription(endpoint);
}

/**
 * Read all push subscription rows.
 */
export function listSubscriptions(): PushSubscriptionRow[] {
  return boardRepository.listPushSubscriptions();
}

/**
 * Record the Pushover names that are empty or not set, for the board snapshot.
 */
export function setPushoverMissing(names: readonly string[]): void {
  boardRepository.setPushoverMissing(names);
}
