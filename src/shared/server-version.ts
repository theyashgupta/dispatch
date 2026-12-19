export const SERVER_VERSION_HEADER = "x-dispatch-version";

export const PROCESS_FEATURES = [
  { label: "answers to questions in the chat", since: "4.18.0" },
];

/** Use the launch label saved on the session, including a fallback for legacy records. */
export function sessionAgentLabel(
  label: string | undefined,
  fallback = "Agent",
): string {
  return label?.trim() || fallback;
}

/** Compare release numbers by major, minor and patch in numeric order. */
export function compareVersions(a: string, b: string): number {
  const as = a.split(".").map((n) => Number(n) || 0);
  const bs = b.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (as[i] ?? 0) - (bs[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Find the first missing process feature, excluding streams that relaunch on the next turn. */
export function restartFeature(
  launchVersion: string | undefined,
  runtime: string | undefined,
  features: readonly { label: string; since: string }[] = PROCESS_FEATURES,
): string | null {
  if (runtime === "stream") return null;
  return (
    features.find(
      (feature) =>
        !launchVersion || compareVersions(launchVersion, feature.since) < 0,
    )?.label ?? null
  );
}
