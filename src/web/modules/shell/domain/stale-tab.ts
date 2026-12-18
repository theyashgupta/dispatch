interface TabState {
  stale: boolean;
  draft: boolean;
  dialog: boolean;
  reloaded: boolean;
}

/** Protect unsaved work and prevent an automatic reload loop. */
export function staleTabAction({ stale, draft, dialog, reloaded }: TabState) {
  if (!stale) return "none";
  return draft || dialog || reloaded ? "bar" : "reload";
}
