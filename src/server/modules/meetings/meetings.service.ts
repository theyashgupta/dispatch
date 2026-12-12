import {
  buildMeetingItems,
  localDate,
  type ActionDraft,
} from "./utils/index.js";
import { upsertItems } from "./data/index.js";
import type { Item } from "../../../shared/types.js";

/**
 * Store the kept drafts of a paste as meeting items dated today.
 */
export async function createMeetingItems(
  meeting: string,
  notes: string | undefined,
  valid: ActionDraft[],
): Promise<{
  items: Item[];
  counts: { inserted: number; updated: number; resolved: number };
}> {
  const now = new Date();
  const items = buildMeetingItems({
    feed: "paste",
    meeting,
    meetingDate: localDate(now),
    drafts: valid,
    now: now.toISOString(),
    ...(notes !== undefined ? { transcript: "paste" as const } : {}),
  });
  const counts = await upsertItems("meeting", items, {
    kind: "append",
  });
  return { items, counts };
}
