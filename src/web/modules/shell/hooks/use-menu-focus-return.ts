import { useEffect, useRef, type RefObject } from "react";
import { SHELL_IDS } from "@/modules/shell/domain/shell-ids";

/**
 * Return focus to the menu button when the phone sheet closes, then run the `afterClose` action.
 *
 * @remarks An overlay opened from the sheet waits for this focus move, because an open dialog pulls
 * the focus back and selects its input, so the next typed key replaces the text.
 */
export function useMenuFocusReturn(
  openMobile: boolean,
  afterClose: RefObject<(() => void) | null>,
): void {
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !openMobile) {
      requestAnimationFrame(() => {
        document.getElementById(SHELL_IDS.navMenu)?.focus();
        const action = afterClose.current;
        afterClose.current = null;
        action?.();
      });
    }
    wasOpen.current = openMobile;
  }, [openMobile, afterClose]);
}
