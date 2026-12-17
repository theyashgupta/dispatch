const LEAD = "Turn ended with no known status";
const MAX_CHARS = 200;
const STATUS_LINE = /^\s*(?:⏺\s*)?[*_`~]*DISPATCH_STATUS:(.*)$/i;
const KNOWN_WORD = /^(?:NEEDS_INPUT|DONE)(?![A-Za-z0-9_])/i;

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

function cap(text: string): string {
  const chars = Array.from(text);
  return chars.length > MAX_CHARS
    ? `${chars.slice(0, MAX_CHARS - 1).join("")}…`
    : text;
}

/** Read the text of the last status line whose word is not one of the two known words. */
function unknownStatus(lines: readonly string[]): string | null {
  const status = lines
    .map((line) => STATUS_LINE.exec(line))
    .filter((match) => match !== null)
    .at(-1);
  if (!status) return null;
  const text = collapse(status[1].replace(/[*`~]/g, ""));
  return text === "" || KNOWN_WORD.test(text) ? null : text;
}

/**
 * Build the reason a card shows when a turn ended with no status word.
 *
 * @remarks An unknown status word says more than the prose around it, so it wins over the last lines.
 */
export function endedReason(text: string | undefined): string {
  const lines = (text ?? "")
    .split("\n")
    .map(collapse)
    .filter((line) => line !== "");
  const unknown = unknownStatus(lines);
  if (unknown !== null) return `${LEAD}: ${cap(unknown)}`;
  const last = lines.at(-1);
  if (last === undefined) return LEAD;
  let tail: string = last;
  for (const line of lines.slice(0, -1).reverse()) {
    const longer = `${line} ${tail}`;
    if (Array.from(longer).length > MAX_CHARS) break;
    tail = longer;
  }
  return `${LEAD}: ${cap(tail)}`;
}
