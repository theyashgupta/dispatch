import { useLayoutEffect, useRef } from "react";

export function useFocusReturn(open: boolean): void {
  const wasOpenRef = useRef(open);
  const openerRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (open === wasOpenRef.current) return;
    wasOpenRef.current = open;
    if (open) {
      const active = document.activeElement;
      openerRef.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null;
      return;
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) opener.focus();
  }, [open]);
}
