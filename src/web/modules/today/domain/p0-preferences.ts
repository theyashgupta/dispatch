import { clampCount } from "./p0.js";

export function parseCount(raw: string | null): number {
  return clampCount(Number(raw));
}
