import { useEffect, useRef } from "react";

/** Radix focuses the content itself after a pointer open. The frame delay lets Radix finish its own focus call first. */
export function useFocusFirstItem() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  return ref;
}
