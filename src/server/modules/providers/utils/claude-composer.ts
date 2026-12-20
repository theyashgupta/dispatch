const BOX_ROW = /^❯ ?/;
const RULE = /^\s*─{3,}/;

/**
 * Read the text in the input box of a CLI pane, or null when no box row shows.
 *
 * @remarks The box row starts at the first column. The slash command menu and the dialogs draw
 * their pointer rows indented, so a `❯` row of a menu under the box is never read as the box.
 */
export function readComposerText(pane: string): string | null {
  const lines = pane.split("\n");
  let at = -1;
  lines.forEach((line, i) => {
    if (BOX_ROW.test(line)) at = i;
  });
  if (at < 0) return null;
  const parts = [lines[at].replace(BOX_ROW, "")];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === "" || RULE.test(line)) break;
    parts.push(line);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
