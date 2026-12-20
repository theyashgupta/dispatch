const TITLE = "This session belongs to another account";
const POINTER = /^❯\s?/;
const BLOCK = [
  /^Started as\s+\S/,
  /^Logged in as\s+\S/,
  /^Exit Claude Code$/,
  /^Change login$/,
  /^Copy to .+ and continue$/,
  /^Continue, and don't ask again for .+$/,
  /^enter to confirm · esc to exit$/,
];
const FIRST_ROW = 2;
const COPY_ROW = 2;

export interface AccountCopyChoice {
  cursor: number;
  copyRow: number;
}

/**
 * Read the dialog that the CLI shows when a resumed conversation was started on another account,
 * or null when the pane does not show exactly that dialog.
 *
 * @remarks Any other text, an extra row or a second pointer reads as null, so Dispatch answers
 * only the dialog it knows. `copyRow` is the row that copies the conversation to the signed-in
 * account; the row that also stops future questions changes a setting of the person.
 */
export function readAccountCopyChoice(pane: string): AccountCopyChoice | null {
  const lines = pane
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const titleAt = lines.lastIndexOf(TITLE);
  if (titleAt < 0) return null;
  const block = lines.slice(titleAt + 1);
  if (block.length !== BLOCK.length) return null;
  const pointers: number[] = [];
  for (const [i, line] of block.entries()) {
    const text = line.replace(POINTER, "");
    if (text !== line) {
      if (i < FIRST_ROW || i >= FIRST_ROW + 4) return null;
      pointers.push(i - FIRST_ROW);
    }
    if (!BLOCK[i].test(text)) return null;
  }
  return pointers.length === 1
    ? { cursor: pointers[0], copyRow: COPY_ROW }
    : null;
}

/** A confirmation shares history, so even a move that selected copy must stop here. */
export function isAccountCopyConfirmation(pane: string): boolean {
  const lines = pane
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    lines.at(-1) === "enter to confirm · esc to cancel" &&
    lines.at(-2)?.replace(POINTER, "") === "Go Back" &&
    lines.at(-3)?.replace(POINTER, "") === "Continue" &&
    lines.some((line) => /^Copy this session to .+\?$/.test(line))
  );
}

export function hasPermissionChoice(pane: string): boolean {
  return /^\s*Allow this command\?\s*\n(?: *\d+\. .+\n)* *❯ +\d+\. /m.test(
    pane.trim().split("\n").slice(-6).join("\n"),
  );
}
