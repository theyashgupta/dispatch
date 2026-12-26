import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  pictureIndex,
  resolvePicture,
  type GalleryItem,
  type ChatPicture,
} from "./picture-gallery";
import { ZoomablePicture } from "./ZoomablePicture";

interface ChatPictureDialogProps {
  pictures: GalleryItem[];
  initial: GalleryItem;
  onClose: () => void;
  restoreFocus: (key: string) => void;
}

function pictureKeys(pictures: GalleryItem[]) {
  return new Set(pictures.map((item) => item.key));
}

export function ChatPictureDialog({
  pictures,
  initial,
  onClose,
  restoreFocus,
}: ChatPictureDialogProps) {
  const [viewer, setViewer] = useState(() => {
    const knownKeys = pictureKeys(pictures);
    const selected = {
      item: resolvePicture(pictures, initial, knownKeys),
      knownKeys,
    };
    return { pictures, selected, opener: selected };
  });
  if (pictures !== viewer.pictures) {
    const previousKeys = pictureKeys(viewer.pictures);
    const follow = ({ item, knownKeys }: typeof viewer.selected) => ({
      item: item && resolvePicture(pictures, item, knownKeys, previousKeys),
      knownKeys,
    });
    setViewer({
      pictures,
      selected: follow(viewer.selected),
      opener: follow(viewer.opener),
    });
  }
  const current = viewer.selected.item;
  useEffect(() => {
    if (!current) onClose();
  }, [current, onClose]);
  if (!current) return null;
  const gallery = pictures.includes(current)
    ? pictures
    : [...pictures, current];
  const index = pictureIndex(gallery, current.key);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex h-dvh max-w-none flex-col gap-0 rounded-none border-0 bg-background p-0 sm:max-w-none"
        onFocus={(event) => {
          if (event.target === event.currentTarget)
            (
              event.currentTarget.querySelector<HTMLElement>(
                '[role="region"]',
              ) ?? event.currentTarget.querySelector("button")
            )?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus(viewer.opener.item?.key ?? initial.key);
        }}
      >
        <ChatPictureContent
          picture={current}
          index={index}
          count={gallery.length}
          navigate={(step) =>
            setViewer({
              ...viewer,
              selected: {
                item: gallery[pictureIndex(gallery, current.key, step)],
                knownKeys: pictureKeys(pictures),
              },
            })
          }
          close={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

interface ChatPictureContentProps {
  picture: ChatPicture;
  index: number;
  count: number;
  navigate: (step: -1 | 1) => void;
  close: () => void;
}

export function ChatPictureContent({
  picture,
  index,
  count,
  navigate,
  close,
}: ChatPictureContentProps) {
  const pan = useRef<(key: string) => boolean>(null);
  const emptyPress = useRef(false);
  return (
    <div
      className="relative flex size-full min-h-0 flex-col gap-4 p-4"
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        if (!pan.current?.(event.key)) {
          if (
            count < 2 ||
            (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
          )
            return;
          navigate(event.key === "ArrowLeft" ? -1 : 1);
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <DialogTitle
          className="min-w-0 flex-1 truncate text-base"
          title={picture.name}
          dir="auto"
        >
          {picture.name}
        </DialogTitle>
        {count > 1 && (
          <span
            className="shrink-0 text-sm text-muted-foreground tabular-nums"
            aria-live="polite"
          >
            {index + 1} of {count}
          </span>
        )}
        <DialogClose asChild>
          <Button
            type="button"
            size="icon-md"
            variant="ghost"
            aria-label="Close picture"
          >
            <X />
          </Button>
        </DialogClose>
      </div>
      <div
        className="mb-12 flex min-h-0 flex-1 items-center justify-center sm:mx-12"
        onPointerDown={(e) => {
          emptyPress.current = e.button === 0 && e.target === e.currentTarget;
        }}
        onPointerUp={(e) => {
          if (e.target !== e.currentTarget) emptyPress.current = false;
        }}
        onPointerCancel={() => {
          emptyPress.current = false;
        }}
        onClick={(e) => {
          if (
            emptyPress.current &&
            e.button === 0 &&
            e.target === e.currentTarget
          )
            close();
          emptyPress.current = false;
        }}
      >
        <ZoomablePicture key={picture.key} picture={picture} pan={pan} />
      </div>
      {count > 1 && (
        <>
          <Button
            type="button"
            size="icon-md"
            aria-label="Previous picture"
            className="absolute bottom-4 left-4 size-10 rounded-full sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            onClick={() => navigate(-1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            size="icon-md"
            aria-label="Next picture"
            className="absolute right-4 bottom-4 size-10 rounded-full sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            onClick={() => navigate(1)}
          >
            <ChevronRight />
          </Button>
        </>
      )}
    </div>
  );
}
