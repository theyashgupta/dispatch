import { queuePicture } from "../../../shared/chat-queue.js";
import type { SessionAttachment } from "../../../shared/session-attachments.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { attachmentLayout } from "./attachment-layout";

interface PictureSources {
  sessionId?: string;
  previews?: Record<string, string>;
}

export function pictureSource(
  file: SessionAttachment,
  eventId: string,
  { sessionId, previews }: PictureSources,
) {
  if (eventId === "pending-send") return previews?.[file.id];
  if (file.id.startsWith("pending-")) return queuePicture(file);
  return sessionId
    ? "/api/chat-attachments/" +
        encodeURIComponent(sessionId) +
        "/" +
        encodeURIComponent(file.id)
    : undefined;
}

export function chatPictures(events: ChatEvent[], sources: PictureSources) {
  return events.flatMap((event) => {
    if (event.type !== "user" || !event.attachments) return [];
    return attachmentLayout(event.attachments).images.map((file, index) => ({
      key: event.id + ":" + index,
      position: index,
      size: file.size,
      name: file.name,
      src: pictureSource(file, event.id, sources),
    }));
  });
}

export type GalleryItem = ReturnType<typeof chatPictures>[number];
export type ChatPicture = Pick<GalleryItem, "key" | "name" | "src">;

/** Keep the live preview through the gap between send completion and transcript delivery. */
export function resolvePicture(
  pictures: GalleryItem[],
  selected: GalleryItem,
  knownKeys: ReadonlySet<string>,
  previousKeys = knownKeys,
) {
  const current = pictures.find((item) => item.key === selected.key);
  if (current || !selected.src) return current;
  const preview = selected.src.startsWith("data:");
  const queued = selected.key.startsWith("queue-");
  const live = preview || queued;
  const baseline = live ? knownKeys : previousKeys;
  const added: GalleryItem[] = [];
  let overlap: GalleryItem | undefined;
  const sameSource = (item: GalleryItem) => item.src === selected.src;
  const samePosition = (item: GalleryItem) =>
    item.position === selected.position;
  const sameFile = (item: GalleryItem) =>
    samePosition(item) && item.size === selected.size;
  for (const item of pictures) {
    if (item.key.startsWith("pending-send:")) continue;
    const inQueue = item.key.startsWith("queue-");
    if (queued && inQueue) continue;
    if (!baseline.has(item.key)) {
      added.push(item);
    } else if (live && !inQueue) {
      added.length = 0;
      if (
        queued &&
        (preview
          ? sameFile(item) && item.name === selected.name
          : samePosition(item) && sameSource(item))
      )
        overlap = item;
    }
  }
  let candidates = added.filter(sameSource);
  if (candidates.length) {
    const aligned = candidates.filter(samePosition);
    if (aligned.length) candidates = aligned;
  } else if (live) {
    candidates = added.filter(sameFile);
    const named = candidates.filter((item) => item.name === selected.name);
    if (named.length) candidates = named;
  }
  const fresh = candidates.find((item) => !previousKeys.has(item.key));
  return (
    fresh ?? candidates.at(-1) ?? overlap ?? (preview ? selected : undefined)
  );
}

/**
 * Prepending history must keep the same occurrence even for repeated uploads.
 * @remarks Adapted from T3 Code ExpandedImageDialog.tsx (MIT).
 */
export function pictureIndex(pictures: ChatPicture[], key: string, step = 0) {
  if (!pictures.length) return -1;
  const index = pictures.findIndex((picture) => picture.key === key);
  if (index < 0) return -1;
  return (
    (((index + step) % pictures.length) + pictures.length) % pictures.length
  );
}

interface Size {
  width: number;
  height: number;
}

/**
 * Keep small rasters at their natural resolution until the user zooms.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function pictureWidth(natural: Size, available: Size, zoom: number) {
  const fit = Math.min(
    1,
    available.width / natural.width,
    available.height / natural.height,
  );
  return Math.max(1, Math.floor(natural.width * fit * zoom));
}

/**
 * Keyboard and trackpad input share the same limits relative to fit.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function pictureZoom(zoom: number, input: string | number) {
  let next = zoom;
  if (typeof input === "number") next *= Math.exp(-input * 0.01);
  else if (input === "Enter" || input === " ") next = zoom > 1 ? 1 : 2;
  else if (input === "+" || input === "=") next *= 1.5;
  else if (input === "-") next /= 1.5;
  else if (input === "0") next = 1;
  return Math.min(8, Math.max(1, next));
}

/**
 * A vertical scrollbar alone must leave the gallery arrows available.
 * @remarks Adapted from T3 Code ZoomableImage.tsx (MIT).
 */
export function picturePan(key: string, zoom: number, horizontal: boolean) {
  if (zoom <= 1) return null;
  if (key === "ArrowUp") return { top: -40 };
  if (key === "ArrowDown") return { top: 40 };
  if (horizontal && key === "ArrowLeft") return { left: -40 };
  if (horizontal && key === "ArrowRight") return { left: 40 };
  return null;
}
