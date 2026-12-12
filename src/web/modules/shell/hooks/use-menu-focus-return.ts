import { useEffect, useRef } from "react";
import { SHELL_IDS } from "@/modules/shell/domain/shell-ids";

/**
 * Return focus to the top bar menu button when the phone navigation sheet closes.
 *
 * @remarks Radix returns focus only to a trigger element, and the menu button is not one.
 */
export function useMenuFocusReturn(openMobile: boolean): void {
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !openMobile) {
      requestAnimationFrame(() =>
        document.getElementById(SHELL_IDS.navMenu)?.focus(),
      );
    }
    wasOpen.current = openMobile;
  }, [openMobile]);
}
