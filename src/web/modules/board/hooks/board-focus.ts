import { MODAL_SELECTOR } from "@/components/ui/hooks/use-shortcuts";
import { CARD_DOM_PREFIX } from "@/modules/board/domain/board-keys";

export function focusedCardId(): string | null {
  const id = document.activeElement?.id ?? "";
  return id.startsWith(CARD_DOM_PREFIX)
    ? id.slice(CARD_DOM_PREFIX.length)
    : null;
}

export function focusCard(id: string | null): void {
  if (id == null) return;
  const el = document.getElementById(`${CARD_DOM_PREFIX}${id}`);
  el?.focus();
  el?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function refocusCard(id: string): void {
  requestAnimationFrame(() => {
    if (document.querySelector(MODAL_SELECTOR) == null) focusCard(id);
  });
}
