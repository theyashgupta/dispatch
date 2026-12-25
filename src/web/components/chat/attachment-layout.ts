import type { SessionAttachment } from "../../../shared/session-attachments.js";

/**
 * A file chip beside a single picture should not cause the picture to be cropped.
 * @remarks Adapted from T3 Code's LoneMessageImage, grid and file cards in TimelineUserMessageRow.tsx (MIT).
 */
export function attachmentLayout(files: SessionAttachment[]) {
  const images = files.filter(
    (file) =>
      file.kind === "image" && /^image\/(png|jpeg|gif|webp)$/.test(file.mime),
  );
  const single = images.length === 1;
  return {
    images,
    chips: files.filter((file) => !images.includes(file)),
    columns: single ? "grid-cols-1" : "grid-cols-2",
    frame: single ? "h-44" : "aspect-4/3",
    fit: single ? "object-contain" : "object-cover",
  };
}
