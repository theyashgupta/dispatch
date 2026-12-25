import { queuePicture } from "../../../shared/chat-queue.js";
import { attachmentLayout } from "./attachment-layout";
import { createContext, useContext, useState } from "react";
import { Paperclip } from "lucide-react";
import type { SessionAttachment } from "../../../shared/session-attachments.js";
import { cn } from "@/lib/utils";

export const ChatAttachmentContext = createContext<{
  sessionId?: string;
  previews?: Record<string, string>;
}>({});

interface ChatAttachmentsProps {
  files: SessionAttachment[];
  pending: boolean;
}

function Picture({
  file,
  src,
  frame,
  fit,
}: {
  file: SessionAttachment;
  src?: string;
  frame: string;
  fit: string;
}) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  return (
    <div
      className={cn(
        "relative flex min-w-0 items-center justify-center overflow-hidden rounded-lg bg-muted",
        frame,
      )}
    >
      {state !== "ready" && (
        <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs wrap-anywhere text-muted-foreground">
          {state === "error" ? file.name + " unavailable" : "Loading picture…"}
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
    </div>
  );
}

export function ChatAttachments({ files, pending }: ChatAttachmentsProps) {
  const { sessionId, previews } = useContext(ChatAttachmentContext);
  const { images, chips, frame, fit, columns } = attachmentLayout(files);
  return (
    <div className="flex w-64 max-w-full min-w-0 flex-col gap-1.5">
      {images.length > 0 && (
        <div className={cn("grid gap-1", columns)}>
          {images.map((file, index) => {
            const src = pending
              ? previews?.[file.id]
              : file.id.startsWith("pending-")
                ? queuePicture(file)
                : sessionId
                  ? "/api/chat-attachments/" +
                    encodeURIComponent(sessionId) +
                    "/" +
                    encodeURIComponent(file.id)
                  : undefined;
            return (
              <Picture
                key={file.id + "-" + index}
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
