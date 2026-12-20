import { useEffect, type RefObject } from "react";

const TABBABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** The Sync to Linear dialog keeps focus on its trigger when it opens, so Radix never sees the first Tab. */
export function useTabIntoDialog(
  contentRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const dialog = contentRef.current;
      if (dialog == null || dialog.contains(document.activeElement)) return;
      const tabbable = Array.from(
        dialog.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR),
      ).filter(
        (el) =>
          !el.hidden &&
          el.closest("[inert]") == null &&
          el.getClientRects().length > 0,
      );
      const target = event.shiftKey ? tabbable.at(-1) : tabbable[0];
      if (target == null) return;
      event.preventDefault();
      target.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [contentRef]);
}
