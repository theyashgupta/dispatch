import {
  describeChainMove,
  parseChainReason,
  parseLoginExpiryReason,
} from "./account-chain.js";
import { COLUMN_LABELS } from "./column-labels.js";
import { LINEAR_PUSH_FAILED_PREFIX } from "./linear-state-map.js";
import type {
  AccountEventType,
  ActivityEvent,
  Column,
  EventType,
} from "./types.js";

export { COLUMN_LABELS };

function moveClause(
  verb: string,
  from: Column | null,
  to: Column | null,
): string {
  if (from == null || to == null) return verb;
  return `${verb} ${COLUMN_LABELS[from]} → ${COLUMN_LABELS[to]}`;
}

/**
 * Fallback for an `ActivityEvent.type` string that matches no `EventType` member.
 *
 * @remarks
 * A historical row such as `plan_ready` can still sit in board.db's untyped TEXT column. The `never` parameter keeps the exhaustiveness check: a new `EventType` member fails to assign here, so only stale on-disk strings reach this.
 */
function describeUnknownEvent(type: never): string {
  void type;
  return "activity";
}

/**
 * Render one `ActivityEvent` as its plain-text verb phrase, with no identifier, timestamp or markup.
 *
 * @remarks
 * The exhaustive `switch` over `EventType` and `AccountEventType` makes a new event kind a compile error instead of a silent default string. `{from}` and `{to}` resolve through the Title Case `COLUMN_LABELS` and degrade to the bare verb when either column is absent.
 */
export function describeEvent(
  event: Omit<ActivityEvent, "type"> & { type: EventType | AccountEventType },
): string {
  switch (event.type) {
    case "sync_in":
      return "synced in from Linear";
    case "move_manual":
      return moveClause("moved", event.fromCol, event.toCol);
    case "move_auto":
      return moveClause("auto-moved", event.fromCol, event.toCol);
    case "status_needs_input":
      return "needs input";
    case "status_agent_done":
      return "agent done";
    case "status_done":
      return "done";
    case "session_start":
      return "session started";
    case "session_resume":
      return "session resumed";
    case "session_relaunch":
      return "session relaunched after a freeze";
    case "session_lost":
      return "session lost";
    case "session_failed":
      return "session failed to start";
    case "resume_failed":
      return "resume failed";
    case "cleanup":
      return "workspace cleaned up";
    case "local_created":
      return "created locally";
    case "sync_out":
      return "synced to Linear";
    case "group_created":
      return "group created";
    case "group_unwound":
      return event.toCol
        ? `unwound, members sent to ${COLUMN_LABELS[event.toCol]}`
        : "unwound";
    case "group_restored":
      return event.toCol
        ? `restored to ${COLUMN_LABELS[event.toCol]}`
        : "restored";
    case "archive_deleted":
      return "archived workspace deleted";
    case "session_reset":
      return "reset to Inbox";
    case "item_promoted":
      return `promoted an item from ${event.source ?? "a source"}`;
    case "linear_state_pushed":
      return event.reason?.startsWith(LINEAR_PUSH_FAILED_PREFIX)
        ? event.reason.slice(LINEAR_PUSH_FAILED_PREFIX.length)
        : `Linear state set to ${event.reason ?? "a new state"}`;
    case "card_board_moved":
      return event.reason
        ? `moved from board ${event.source ?? "another board"}, was ${event.reason}`
        : `moved from board ${event.source ?? "another board"}`;
    case "board_deleted":
      return event.reason ? `board ${event.reason} deleted` : "board deleted";
    case "account_moved":
      return event.reason
        ? `Claude account moved: ${event.reason}`
        : "Claude account moved";
    case "account_change_dropped":
      return event.reason ?? "Queued account change dropped";
    case "account_login_changed":
      return "home Claude login changed";
    case "account_login_failed":
      return event.reason
        ? `Claude login failed: ${event.reason}`
        : "Claude login failed";
    case "account_login_expiring": {
      const facts = parseLoginExpiryReason(event.reason);
      if (facts) {
        const verb =
          Date.parse(facts.expiresAt) <= Date.parse(event.ts)
            ? "expired"
            : "expires";
        return `${facts.label} login ${verb} on ${new Date(facts.expiresAt).toLocaleString()}`;
      }
      return event.reason
        ? `Claude login expires on ${new Date(event.reason).toLocaleString()}`
        : "Claude login expires soon";
    }
    case "account_failover": {
      const facts = parseChainReason(event.reason);
      return facts
        ? describeChainMove("failover", facts)
        : "Claude account at its usage limit";
    }
    case "account_return": {
      const facts = parseChainReason(event.reason);
      return facts
        ? describeChainMove("return", facts)
        : "Claude account reset";
    }
    case "account_chain_exhausted":
      return event.reason
        ? `Every account is at its limit; the earliest reset is ${new Date(event.reason).toLocaleString()}`
        : "Every account is at its limit; the earliest reset is unknown";
    default:
      return describeUnknownEvent(event.type);
  }
}
