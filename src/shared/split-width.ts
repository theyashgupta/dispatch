export const SPLIT_WIDTH_MIN = 320;
export const SPLIT_WIDTH_MAX = 720;
export const SPLIT_WIDTH_DEFAULT = 480;

export function clampSplitWidth(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return SPLIT_WIDTH_DEFAULT;
  }
  return Math.min(SPLIT_WIDTH_MAX, Math.max(SPLIT_WIDTH_MIN, Math.round(raw)));
}
