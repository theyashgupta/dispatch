type Row = { id: string };

/** A live append can include the server copy of a message that already entered. */
function enteringRows(
  previous: readonly Row[] | null,
  next: readonly Row[],
  history = false,
): string[] {
  if (previous === null || history) return [];
  const pending = previous.at(-1)?.id === "pending-send";
  const prefix = pending ? previous.slice(0, -1) : previous;
  if (
    next.length <= previous.length ||
    !prefix.every((row, i) => row.id === next[i]?.id)
  )
    return [];
  const added = next.slice(previous.length);
  return added.length > 3 ? [] : added.map((row) => row.id);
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

/** Intermediate scroll events belong to the follow until the reader takes control. */
export function followState(
  bottom: boolean,
  following: boolean,
  interrupted: boolean,
): boolean {
  return following ? !interrupted : bottom;
}

/** Keep only the visual copy while the old request closes. */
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
  arrival: boolean;
}

/** Keep an animation in progress when the next token changes the same row. */
export function rowMotion(
  previous: RowMotion | null,
  items: readonly Row[],
  history: boolean,
  reduced: boolean,
): RowMotion {
  const added = enteringRows(previous?.items ?? null, items, history);
  const active =
    previous?.active.filter((id) => items.some((item) => item.id === id)) ?? [];
  return {
    items,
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
