import { PANEL_MIN_WIDTH_PX } from "../../../../shared/side-panel-width.js";

export const REVIEW_CHAT_WIDTH_KEY = "dsp.pr.chat.width";

const LIST_WIDTH = 340;
const RAIL_WIDTH = 64;
const DEFAULT_CHAT_WIDTH = 420;

/**
 * Reserve the minimum detail width before choosing how much of the list to show.
 *
 * @remarks These widths match the list, rail and default inline panel in the page layout.
 */
export function reviewChatLayout(pageWidth: number, savedWidth: number | null) {
  const preferredWidth = Math.max(
    PANEL_MIN_WIDTH_PX,
    savedWidth ?? DEFAULT_CHAT_WIDTH,
  );
  const available = pageWidth - PANEL_MIN_WIDTH_PX;
  if (available >= LIST_WIDTH + preferredWidth)
    return { layout: "list", chatWidth: preferredWidth };
  const railLimit = available - RAIL_WIDTH;
  if (railLimit >= PANEL_MIN_WIDTH_PX)
    return { layout: "rail", chatWidth: Math.min(preferredWidth, railLimit) };
  return { layout: "expanded", chatWidth: pageWidth };
}
