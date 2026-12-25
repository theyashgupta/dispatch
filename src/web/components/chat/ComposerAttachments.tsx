import { Spinner } from "@/components/ui/spinner";
import type { UploadState } from "./attachment-uploads";
import { useRef } from "react";
import {
  FileText,
  Image as ImageIcon,
  Paperclip,
  RotateCw,
  X,
} from "lucide-react";
import type { SessionAttachmentKind } from "../../../shared/session-attachments.js";
import { Button } from "@/components/ui/button";
import { formatBytes } from "../../../shared/composer-attachments.js";

export interface ComposerAttachment {
  id: string;
  name: string;
  size: number;
  kind: SessionAttachmentKind;
  file: File;
  upload: UploadState;
  url: string | null;
}

interface ComposerAttachmentStripProps {
  attachments: readonly ComposerAttachment[];
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}

/**
 * Show upload status and recovery controls beside each file.
 * @remarks Adapted from T3 Code ComposerAttachmentStrip.tsx.
 */
export function ComposerAttachmentStrip({
  attachments,
  onRemove,
  onRetry,
}: ComposerAttachmentStripProps) {
  if (attachments.length === 0) return null;
  return (
    <ul
      aria-label="Attached files"
      className="m-0 flex max-h-32 list-none flex-wrap gap-(--space-xs) overflow-y-auto px-(--space-md) pt-(--space-md) pb-0"
    >
      {attachments.map((a) => (
        <li
          key={a.id}
          className="flex min-h-8 max-w-60 min-w-0 items-center gap-(--space-xs) rounded-md border border-border bg-muted pr-0.5 pl-(--space-xs) text-sm text-foreground"
        >
          {a.url !== null ? (
            <img
              src={a.url}
              alt=""
              className="size-6 shrink-0 rounded-(--radius-sm) object-cover"
            />
          ) : a.kind === "image" ? (
            <ImageIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          ) : (
            <FileText
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          )}
          <div className="min-w-0">
            <div title={a.name} className="truncate">
              {a.name}
            </div>
            {a.upload.status === "failed" && (
              <div className="text-xs wrap-anywhere text-destructive-text">
                {a.upload.reason}
              </div>
            )}
          </div>
          {a.upload.status === "uploading" && (
            <Spinner className="shrink-0" aria-label={"Uploading " + a.name} />
          )}
          {a.upload.status === "failed" && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6 shrink-0"
              aria-label={"Retry upload for " + a.name}
              onClick={() => onRetry(a.id)}
            >
              <RotateCw aria-hidden="true" />
            </Button>
          )}
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatBytes(a.size)}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 shrink-0"
            aria-label={`Remove ${a.name}`}
            onClick={() => onRemove(a.id)}
          >
            <X aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

interface ComposerAttachButtonProps {
  disabled: boolean;
  onPick: (files: File[]) => void;
}

export function ComposerAttachButton({
  disabled,
  onPick,
}: ComposerAttachButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          onPick(files);
        }}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Attach files"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Paperclip aria-hidden="true" />
      </Button>
    </>
  );
}
