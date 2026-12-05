import type { PrRow } from "../../../../shared/pr-rows.js";
import { isMine } from "./pr-review.js";

export interface PrGroup {
  key: string;
  label: string;
  rows: PrRow[];
}

/**
 * Split the rows into "From colleagues" and "Yours", keeping the row order inside each group.
 *
 * @remarks A row is yours when its author is the connected GitHub login. A group with no row is left out.
 */
export function groupPrRows(
  rows: readonly PrRow[],
  login: string | null,
): PrGroup[] {
  return [
    {
      key: "colleagues",
      label: "From colleagues",
      rows: rows.filter((row) => !isMine(row.author, login)),
    },
    {
      key: "yours",
      label: "Yours",
      rows: rows.filter((row) => isMine(row.author, login)),
    },
  ].filter((group) => group.rows.length > 0);
}

export function initialsOf(author: string): string {
  return author === "" ? "?" : author.slice(0, 2).toUpperCase();
}
