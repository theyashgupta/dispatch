import { pictureSource } from "./picture-gallery";
import { Button } from "@/components/ui/button";
import { attachmentLayout } from "./attachment-layout";
import { createContext, useContext, useState } from "react";
import { Paperclip } from "lucide-react";
import type { SessionAttachment } from "../../../shared/session-attachments.js";
import { cn } from "@/lib/utils";

export const ChatAttachmentContext = createContext<{
  sessionId?: string;
  previews?: Record<string, string>;
  openPicture?: (key: string, opener: HTMLButtonElement) => void;
}>({});

interface ChatAttachmentsProps {
  files: SessionAttachment[];
  eventId: string;
}

function Picture({
  pictureKey,
  file,
  src,
  frame,
  fit,
}: {
  pictureKey: string;
  file: SessionAttachment;
  src?: string;
  frame: string;
  fit: string;
}) {
  const { openPicture } = useContext(ChatAttachmentContext);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  return (
    <Button
      type="button"
      variant="ghost"
      size="wrap"
      aria-label={"Open picture " + file.name}
      aria-haspopup="dialog"
      data-picture-key={pictureKey}
      onClick={(e) => openPicture?.(pictureKey, e.currentTarget)}
      className={cn(
        "relative flex w-full min-w-0 items-center justify-center overflow-hidden rounded-lg bg-muted p-0 text-base font-normal whitespace-normal",
        frame,
      )}
    >
      {state !== "ready" && (
        <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs wrap-anywhere text-muted-foreground">
          {!src || state === "error"
            ? file.name + " unavailable"
            : "Loading picture…"}
        </span>
      )}
      {src && state !== "error" && (
        <img
          alt={file.name}
          src={src}
          decoding="async"
          loading="lazy"
          className={cn("size-full", fit, state === "loading" && "opacity-0")}
          onLoad={() => setState("ready")}
          onError={() => setState("error")}
        />
      )}
    </Button>
  );
}

export function ChatAttachments({ files, eventId }: ChatAttachmentsProps) {
  const sources = useContext(ChatAttachmentContext);
  const { images, chips, frame, fit, columns } = attachmentLayout(files);
  return (
    <div className="flex w-64 max-w-full min-w-0 flex-col gap-1.5">
      {images.length > 0 && (
        <div className={cn("grid gap-1", columns)}>
          {images.map((file, index) => {
            const src = pictureSource(file, eventId, sources);
            return (
              <Picture
                key={file.id + "-" + index}
                pictureKey={eventId + ":" + index}
                file={file}
                src={src}
                frame={frame}
                fit={fit}
              />
            );
          })}
        </div>
      )}
      {chips.map((file, index) => (
        <span
          key={file.id + "-" + index}
          className="flex max-w-full min-w-0 items-center gap-2 self-start rounded-lg bg-muted px-2 py-1.5 text-sm"
        >
          <Paperclip aria-hidden className="size-4 shrink-0" />
          <span dir="auto" title={file.name} className="truncate">
            {file.name}
          </span>
        </span>
      ))}
    </div>
  );
}
