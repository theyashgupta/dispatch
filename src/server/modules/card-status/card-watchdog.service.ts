export interface WatchdogDeps {
  configDirOf: (cardId: string, sessionId: string) => string;
}

/** Start the watchdog and return a function that stops it. */
export function startCardWatchdog(deps: WatchdogDeps): () => void {
  void deps;
  return () => undefined;
}
