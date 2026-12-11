import { useEffect } from "react";

/**
 * Publish the space from the top of an element to the bottom of the window as `--toast-clearance` on the document root.
 *
 * @remarks The shell lifts its bottom toasts by this value, so a toast lands above the review action bar
 * whether the bar is pinned to the bottom or ends mid-screen. The sticky bar does not move on scroll, so
 * only size changes of the bar and of the whole scroll content are observed. A hidden bar has no box and gives no clearance.
 */
export function useToastClearance(el: HTMLElement | null): void {
  useEffect(() => {
    if (el == null) return;
    const root = document.documentElement;
    const update = () => {
      const box = el.getBoundingClientRect();
      const clearance =
        box.height > 0 ? Math.max(0, window.innerHeight - box.top) : 0;
      root.style.setProperty("--toast-clearance", `${clearance}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    const content = el.closest(
      "[data-slot=scroll-area-viewport]",
    )?.firstElementChild;
    if (content) observer.observe(content);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--toast-clearance");
    };
  }, [el]);
}
