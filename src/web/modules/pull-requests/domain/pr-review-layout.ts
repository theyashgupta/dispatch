import { PANEL_MIN_WIDTH_PX } from "../../../../shared/side-panel-width.js";

export const REVIEW_CHAT_WIDTH_KEY = "dsp.pr.chat.width";

/** These widths match the list, rail and default inline panel in the page layout. */
const LIST_WIDTH = 340;
const RAIL_WIDTH = 64;
const DEFAULT_CHAT_WIDTH = 420;

/** Reserve the minimum detail width before choosing how much of the list to show. */
export function reviewChatLayout(pageWidth: number, savedWidth: number | null) {
  const chatWidth = Math.max(
    PANEL_MIN_WIDTH_PX,
    savedWidth ?? DEFAULT_CHAT_WIDTH,
  );
  const available = pageWidth - chatWidth - PANEL_MIN_WIDTH_PX;
  if (available >= LIST_WIDTH) return "list";
  if (available >= RAIL_WIDTH) return "rail";
  return "expanded";
}
