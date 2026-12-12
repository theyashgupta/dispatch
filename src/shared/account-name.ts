import { DEFAULT_CLAUDE_ACCOUNT_ID } from "./types.js";

export const MAX_ACCOUNT_LABEL_LEN = 64;

export interface NamedAccount {
  id: string;
  email: string;
  label?: string;
  isDefault?: boolean;
}

/**
 * Mask an email for display: the first two characters of the local part, then `***@` and the domain.
 *
 * @remarks A local part of one or two characters keeps fewer characters, so the mask never prints
 * the whole local part. A string with no `@` is not an email and shows as `***`.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 0) return "***";
  const local = email.slice(0, at);
  const keep = Math.min(2, Math.max(local.length - 1, 0));
  return `${local.slice(0, keep)}***@${email.slice(at + 1)}`;
}

const EMAIL_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/**
 * Replace each email in a stored text with the name of its account, or with its mask when no
 * account has that exact email.
 *
 * @remarks A JSON text is parsed and written again, so a name with a quote cannot break it. A
 * masked email has no character before its `@` that the pattern takes, so it stays as it is.
 */
export function maskStoredEmails(
  text: string,
  names: ReadonlyMap<string, string>,
): string {
  const swap = (value: string): string =>
    value.replace(
      EMAIL_PATTERN,
      (email) => names.get(email) ?? maskEmail(email),
    );
  if (swap(text) === text) return text;
  if (!text.startsWith("{")) return swap(text);
  try {
    return JSON.stringify(
      JSON.parse(text, (_key, value: unknown) =>
        typeof value === "string" ? swap(value) : value,
      ),
    );
  } catch {
    return swap(text);
  }
}

/**
 * Clean a label typed by a person: control and invisible format characters become spaces, runs
 * of spaces become one, and the ends are trimmed.
 *
 * @remarks Format characters include the bidi overrides, which could make one label look like
 * another account's name.
 * @returns The clean label, or `undefined` when nothing is left.
 */
export function cleanAccountLabel(raw: string): string | undefined {
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean === "" ? undefined : clean;
}

/**
 * Give each account its display name: the label, else "Default" for the home login, else the
 * masked email.
 *
 * @remarks Two masked emails or two labels can be the same text. Each name that clashes gets the
 * shortest id prefix, at least four characters, that is unique in its clash group, so the suffix
 * does not change when the list order changes.
 */
export function accountDisplayNames(
  accounts: readonly NamedAccount[],
): Map<string, string> {
  const base = new Map(
    accounts.map((a) => [
      a.id,
      a.label ??
        (a.isDefault === true || a.id === DEFAULT_CLAUDE_ACCOUNT_ID
          ? "Default"
          : maskEmail(a.email)),
    ]),
  );
  const groups = new Map<string, string[]>();
  for (const [id, name] of base) {
    groups.set(name, [...(groups.get(name) ?? []), id]);
  }
  const suffixLen = new Map<string, number>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    let len = 4;
    while (new Set(ids.map((id) => id.slice(0, len))).size < ids.length) {
      len += 1;
    }
    for (const id of ids) suffixLen.set(id, len);
  }
  return new Map(
    [...base].map(([id, name]) => {
      const len = suffixLen.get(id);
      return [id, len === undefined ? name : `${name} (${id.slice(0, len)})`];
    }),
  );
}
