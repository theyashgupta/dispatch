import { attachZoom, attachPictureDrag } from "./picture-viewport";
import {
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import { picturePan, pictureWidth, type ChatPicture } from "./picture-gallery";

interface ZoomablePictureProps {
  picture: ChatPicture;
  pan: Ref<(key: string) => boolean>;
}

export function ZoomablePicture({ picture, pan }: ZoomablePictureProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState<{
    natural: { width: number; height: number };
    available: { width: number; height: number };
  }>();
  const width = fit && pictureWidth(fit.natural, fit.available, zoom);
  const measure = useCallback((image: HTMLImageElement | null) => {
    const area = image?.parentElement?.parentElement;
    if (!image || !area) return;
    const refit = () => {
      if (!image.naturalWidth) return;
      setFit({
        natural: { width: image.naturalWidth, height: image.naturalHeight },
        available: { width: area.clientWidth, height: area.clientHeight },
      });
      setZoom(1);
    };
    const observer = new ResizeObserver(refit);
    observer.observe(area);
    image.addEventListener("load", refit);
    return () => {
      observer.disconnect();
      image.removeEventListener("load", refit);
    };
  }, []);
  useImperativeHandle(
    pan,
    () => (key: string) => {
      const el = viewport.current;
      if (!el) return false;
      const delta = picturePan(key, zoom, el.scrollWidth > el.offsetWidth);
      if (!delta) return false;
      el.scrollBy(delta);
      return true;
    },
    [zoom],
  );

  const attachViewport = useCallback(
    (el: HTMLDivElement | null) => {
      viewport.current = el;
      if (!el || !width) return;
      const commit = (value: number) => flushSync(() => setZoom(value));
      const detachZoom = attachZoom(el, zoom, commit);
      const detachDrag = attachPictureDrag(el, zoom, commit);
      return () => {
        detachZoom();
        detachDrag();
        viewport.current = null;
      };
    },
    [width, zoom],
  );

  if (!picture.src || failed)
    return (
      <p role="status" className="text-center text-muted-foreground">
        Picture unavailable. The file may have been moved or deleted.
      </p>
    );

  return (
    <>
      {!width && (
        <span role="status" className="absolute text-muted-foreground">
          Loading picture…
        </span>
      )}
      <div
        ref={attachViewport}
        role="region"
        aria-label={picture.name + ", zoomable picture"}
        aria-description="Click or press Enter to toggle zoom. Use plus or minus to zoom and 0 to fit. Pinch or Ctrl+scroll to zoom. Drag or use arrow keys to pan."
        tabIndex={0}
        className={cn(
          "max-h-full max-w-full min-w-0 overflow-auto overscroll-contain rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
        )}
      >
        <img
          src={picture.src}
          alt={picture.name}
          draggable={false}
          width={width}
          className={cn(
            "block h-auto max-w-none select-none",
            !width && "invisible",
          )}
          ref={measure}
          onError={() => setFailed(true)}
        />
      </div>
      <span aria-live="polite" className="sr-only">
        {Math.round(zoom * 100)}% zoom
      </span>
    </>
  );
}
