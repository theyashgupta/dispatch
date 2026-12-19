export type LastOpenedMap = Record<string, string>;

/**
 * Tell whether a card's agent output is unseen since the viewer last opened its panel.
 *
 * @remarks ISO-8601 timestamps compare correctly as strings.
 */
export function isUnseen(
  outputChangedAt: string | undefined,
  lastOpenedIso: string | undefined,
): boolean {
  if (outputChangedAt == null) return false;
  if (lastOpenedIso == null) return true;
  return outputChangedAt > lastOpenedIso;
}
