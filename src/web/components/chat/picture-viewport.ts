import { wheelPixels } from "../../../shared/chat-motion.js";
import { pictureZoom } from "./picture-gallery";

type Viewport = Pick<
  HTMLElement,
  "scrollLeft" | "scrollTop" | "clientHeight" | "clientWidth"
> & { getBoundingClientRect: () => { left: number; top: number } };
type Point = Pick<MouseEvent, "clientX" | "clientY">;

/**
 * Commit the new size before measuring the centered viewport again to preserve the cursor anchor.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function zoomAt(
  el: Viewport,
  zoom: number,
  next: number,
  commit: (value: number) => void,
  point?: Point,
) {
  if (zoom === next) return;
  const bounds = el.getBoundingClientRect();
  const x = point ? point.clientX - bounds.left : el.clientWidth / 2;
  const y = point ? point.clientY - bounds.top : el.clientHeight / 2;
  const left = ((el.scrollLeft + x) * next) / zoom;
  const top = ((el.scrollTop + y) * next) / zoom;
  commit(next);
  const resized = el.getBoundingClientRect();
  el.scrollLeft = left - (bounds.left + x - resized.left);
  el.scrollTop = top - (bounds.top + y - resized.top);
}

/**
 * Native wheel listeners can cancel browser pinch zoom while ordinary scrolling remains available.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function attachZoom(
  el: HTMLDivElement,
  zoom: number,
  commit: (value: number) => void,
) {
  const wheel = (event: WheelEvent) => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    const delta = wheelPixels(event.deltaY, event.deltaMode, el.clientHeight);
    zoomAt(el, zoom, pictureZoom(zoom, delta), commit, event);
  };
  const keydown = (event: KeyboardEvent) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !["Enter", " ", "+", "=", "-", "0"].includes(event.key)
    )
      return;
    event.preventDefault();
    if (!event.repeat || (event.key !== "Enter" && event.key !== " "))
      zoomAt(el, zoom, pictureZoom(zoom, event.key), commit);
  };
  el.addEventListener("wheel", wheel, { passive: false });
  el.addEventListener("keydown", keydown);
  return () => {
    el.removeEventListener("wheel", wheel);
    el.removeEventListener("keydown", keydown);
  };
}

/**
 * A captured drag also fires a click on release, which must not reset the zoom.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function attachPictureDrag(
  el: HTMLDivElement,
  zoom: number,
  commit: (value: number) => void,
) {
  let drag:
    | { id: number; x: number; y: number; left: number; top: number }
    | undefined;
  let suppressClick = false;
  const down = (e: PointerEvent) => {
    if (drag) return;
    suppressClick = false;
    if (e.pointerType !== "mouse" || e.button !== 0 || zoom <= 1) return;
    const bounds = el.getBoundingClientRect();
    if (
      e.clientX - bounds.left >= el.clientWidth ||
      e.clientY - bounds.top >= el.clientHeight
    )
      return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    el.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) suppressClick = true;
    el.scrollLeft = drag.left - dx;
    el.scrollTop = drag.top - dy;
  };
  const release = (e: PointerEvent) => {
    if (drag?.id === e.pointerId) drag = undefined;
  };
  const click = (e: MouseEvent) => {
    if (!suppressClick && e.detail <= 1)
      zoomAt(el, zoom, pictureZoom(zoom, "Enter"), commit, e);
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("lostpointercapture", release);
  el.addEventListener("click", click);
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("lostpointercapture", release);
    el.removeEventListener("click", click);
  };
}
