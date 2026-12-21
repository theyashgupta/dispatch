import { boardRepository } from "../../../store/board-repository.js";
import type { PushSubscriptionRow } from "./push.schema.js";

export function addSubscription(sub: PushSubscriptionRow): boolean {
  return boardRepository.addPushSubscription(sub);
}

export function removeSubscription(endpoint: string): boolean {
  return boardRepository.removePushSubscription(endpoint);
}

export function listSubscriptions(): PushSubscriptionRow[] {
  return boardRepository.listPushSubscriptions();
}

export function setPushoverMissing(names: readonly string[]): void {
  boardRepository.setPushoverMissing(names);
}
