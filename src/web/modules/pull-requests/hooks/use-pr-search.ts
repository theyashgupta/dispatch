import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { MODAL_SELECTOR } from "@/components/ui/hooks/use-shortcuts";
import type { PrRow } from "../../../../shared/pr-rows.js";

/** Drop the old result immediately while the next target settles. */
export function useSettledPrSearch(search: string): boolean {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  return search === settled;
}

/** Keep paste and pending Enter scoped to this page and the current search. */
export function usePrSearchInput({
  search,
  change,
  expand,
  row,
  loading,
  open,
}: {
  search: string;
  change: (value: string) => void;
  expand: () => void;
  row: PrRow | null;
  loading: boolean;
  open: (row: PrRow) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<string | null>(null);
  const focus = useRef(false);
  const expandRef = useRef(expand);

  useLayoutEffect(() => {
    expandRef.current = expand;
    if (focus.current && input.current) {
      focus.current = false;
      input.current.focus();
    }
  });

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const target = event.target;
      if (
        event.defaultPrevented ||
        document.querySelector(
          `${MODAL_SELECTOR}, dialog[open], [role="dialog"], [role="alertdialog"]`,
        ) ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea")))
      )
        return;
      const text = event.clipboardData?.getData("text/plain")?.trim();
      if (!text) return;
      event.preventDefault();
      if (input.current) input.current.focus();
      else {
        focus.current = true;
        expandRef.current();
      }
      change(text);
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [change]);

  useEffect(() => {
    if (pending.current !== search || !loading) {
      const requested = pending.current === search;
      pending.current = null;
      if (requested && row && document.activeElement === input.current)
        open(row);
    }
  }, [search, row, loading, open]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      pending.current = null;
      change("");
    } else if (event.key === "Enter" && !event.repeat) {
      event.preventDefault();
      if (row) open(row);
      else if (loading) pending.current = search;
    }
  }

  return { ref: input, onKeyDown };
}
