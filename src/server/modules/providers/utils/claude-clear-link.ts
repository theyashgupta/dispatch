import { CLAUDE_SESSION_ID } from "../../../../shared/claude-session-id.js";

/**
 * The earlier session id that a `derived-from` transcript entry names for a `/clear`, or null.
 *
 * @remarks Takes a raw line or an entry that the caller parsed. The id is checked against the session id
 * pattern, so a caller can build a file name from it.
 */
export function clearedFrom(source: string | object): string | null {
  let entry: unknown = source;
  if (typeof source === "string") {
    try {
      entry = JSON.parse(source);
    } catch {
      return null;
    }
  }
  if (typeof entry !== "object" || entry === null) return null;
  const { type, sessions } = entry as { type?: unknown; sessions?: unknown };
  if (type !== "derived-from" || !Array.isArray(sessions)) return null;
  const from = sessions.find(
    (s): s is { id?: unknown } =>
      typeof s === "object" &&
      s !== null &&
      (s as { type?: unknown }).type === "claude_code_session" &&
      (s as { via?: unknown }).via === "clear",
  );
  const id = typeof from?.id === "string" ? from.id : "";
  return CLAUDE_SESSION_ID.test(id) ? id : null;
}
