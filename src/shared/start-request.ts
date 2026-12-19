import type { Card } from "./types.js";

export interface StartRequest {
  cardId: string;
  newSession?: boolean;
  extraDirection?: string;
  playbookTag?: string;
  playbook?: string;
}

export function startTarget(
  req: string | StartRequest,
  cards: readonly Card[] | undefined,
): Card | undefined {
  const id = typeof req === "string" ? req : req.cardId;
  return cards?.find((card) => card.id === id);
}
