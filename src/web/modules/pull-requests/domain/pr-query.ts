import type { PrRow } from "../../../../shared/pr-rows.js";

export type PrTarget = Pick<PrRow, "owner" | "name" | "number">;

export type PrQuery =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "target"; target: PrTarget }
  | { kind: "not-pr" }
  | { kind: "other-host" };

function validPart(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\w.-]+$/.test(value) &&
    value !== "." &&
    value !== ".."
  );
}

/** Stored targets and typed references must obey the same path and number rules. */
export function parsePrTarget(value: unknown): PrTarget | null {
  if (!value || typeof value !== "object") return null;
  if (!("owner" in value && "name" in value && "number" in value)) return null;
  const { owner, name, number } = value;
  if (!validPart(owner) || !validPart(name)) return null;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1)
    return null;
  return { owner, name, number };
}

/** GitHub preserves spelling but ignores case in owner and repository names. */
export function samePrTarget(a: PrTarget, b: PrTarget): boolean {
  return (
    a.number === b.number &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.name.toLowerCase() === b.name.toLowerCase()
  );
}

/** Match the original path because URL normalizes away dot segments. */
export function classifyPrQuery(input: string): PrQuery {
  const text = input.trim().replace(/^github\.com\//i, "https://github.com/");
  if (!text) return { kind: "empty" };
  let match = /^([^/\s#]+)\/([^/\s#]+)#(\d+)$/.exec(text);
  if (/^[a-z][\w+.-]*:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return { kind: "not-pr" };
    }
    if (url.hostname !== "github.com") return { kind: "other-host" };
    match =
      /^https:\/\/[^/?#\\\s]+\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(
        text,
      );
    if (!match) return { kind: "not-pr" };
  }
  if (!match) return { kind: "text", text };
  const target = parsePrTarget({
    owner: match[1],
    name: match[2],
    number: Number(match[3]),
  });
  return target ? { kind: "target", target } : { kind: "not-pr" };
}
