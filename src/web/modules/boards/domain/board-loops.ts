import type { BoardCount } from "../../../../shared/types.js";

const SHOWN = 3;

export function loopsLabels(loops: BoardCount["loops"]): string[] | null {
  if (loops.length === 0) return null;
  const parts = loops
    .slice(0, SHOWN)
    .map((loop) =>
      loop.percent === null
        ? `${loop.groupId} no loop progress`
        : `${loop.groupId} ${loop.percent}%`,
    );
  if (loops.length > SHOWN) parts.push(`+${loops.length - SHOWN} more`);
  return parts;
}
