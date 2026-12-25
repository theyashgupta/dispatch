type Row = { id: string };

/** The local send stays at the end while live rows arrive before its server copy. */
function enteringRows(
  previous: readonly Row[] | null,
  next: readonly Row[],
  history = false,
): string[] {
  if (previous === null || history) return [];
  const before = previous.filter((row) => row.id !== "pending-send");
  const after = next.filter((row) => row.id !== "pending-send");
  if (
    after.length <= before.length ||
    !before.every((row, index) => row.id === after[index].id)
  )
    return [];
  return after.slice(before.length).map((row) => row.id);
}

/** A stream or resize must reach the bottom even during a smooth scroll. */
export function followBehavior(
  pinned: boolean,
  arrival: boolean,
  reduced: boolean,
) {
  if (!pinned) return null;
  return arrival && !reduced ? "smooth" : "instant";
}

export type FollowInput =
  | { type: "wheel" | "touchstart" }
  | { type: "keydown"; key: string }
  | { type: "pointerdown"; x: number; width: number };

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/** The scrollbar can be on either side of the content. */
export function interruptsFollow(
  following: boolean,
  input: FollowInput,
): boolean {
  if (!following) return false;
  if (input.type === "keydown") return SCROLL_KEYS.has(input.key);
  if (input.type === "pointerdown")
    return input.x < 0 || input.x >= input.width;
  return true;
}

/** A wheel can report lines or pages while scrollBy needs pixels. */
export function wheelPixels(
  deltaY: number,
  deltaMode: number,
  pageHeight: number,
): number {
  if (deltaMode === 1) return deltaY * 16;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}

/** Intermediate scroll events belong to the follow until the reader takes control. */
export function followState(
  bottom: boolean,
  following: boolean,
  interrupted: boolean,
) {
  const moving = following && !interrupted && !bottom;
  return { following: moving, pinned: bottom || moving };
}

export function requestPanel<T>(
  previous: T | null,
  current: T | null,
  reduced: boolean,
) {
  const inert = previous !== null && current === null && !reduced;
  return { panel: inert ? previous : current, inert };
}

interface RowMotion {
  items: readonly Row[];
  active: string[];
  appended: string[];
  arrival: boolean;
}

/** Keep an animation in progress when the next token changes the same row. */
export function rowMotion(
  previous: RowMotion | null,
  items: readonly Row[],
  history: boolean,
  reduced: boolean,
): RowMotion {
  const appended = enteringRows(previous?.items ?? null, items, history);
  const added = appended.length > 3 ? [] : appended;
  const active =
    previous?.active.filter((id) => items.some((item) => item.id === id)) ?? [];
  return {
    items,
    appended: reduced ? [] : appended,
    active: reduced ? [] : [...active, ...added],
    arrival: added.length > 0,
  };
}

/** An answer takes effect at the click, even if the server still lists the request. */
export function answerAllowed(
  id: string,
  answering: string | null,
  sent: string | null,
  failed: string | undefined,
): boolean {
  return answering !== id && (sent !== id || failed === id);
}

/** Preserve a draft on first open and return focus to a failed request for a retry. */
export function shouldFocusRequest(
  closing: boolean,
  failed: boolean,
  typing: boolean,
): boolean {
  return !closing && (failed || !typing);
}

export const REVEAL_INTERVAL_MS = 50;

/** Cap the backlog at 300 ms of typing even when a single batch contains many lines. */
export function revealLength(
  previous: number,
  total: number,
  elapsedMs: number,
) {
  const perSecond = 160;
  return Math.min(
    total,
    Math.max(
      total - perSecond * 0.3,
      previous +
        (elapsedMs < REVEAL_INTERVAL_MS ? 0 : (elapsedMs * perSecond) / 1000),
    ),
  );
}
