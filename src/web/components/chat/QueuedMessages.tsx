import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Copy, Paperclip, X } from "lucide-react";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { focusAfterRemove, queuePreview } from "./queued-messages";

interface QueuedMessagesProps {
  agentLabel?: string;
  sessionId?: string;
  loading?: boolean;
  readError?: boolean;
  disabled?: boolean;
  onRetry?: () => void;
  rows: readonly QueueRow[];
  running?: boolean;
  defaultExpanded?: boolean;
  onSend: (row: QueueRow) => void;
  onSendQueue: (held: QueueRow) => void;
  onRemove: (row: QueueRow) => void;
  onCopy: (text: string) => void;
  onFocusComposer: () => void;
}

export function QueuedMessages({
  agentLabel,
  sessionId,
  loading,
  readError,
  disabled,
  onRetry,
  rows,
  running = false,
  defaultExpanded = false,
  onSend,
  onSendQueue,
  onRemove,
  onCopy,
  onFocusComposer,
}: QueuedMessagesProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const listId = useId();
  const list = useRef<HTMLOListElement>(null);
  const removing = useRef<{ id: string; index: number } | null>(null);
  const { count, held, collapsible, visible } = queuePreview(
    rows,
    expanded,
    running,
    agentLabel,
    sessionId,
  );

  useLayoutEffect(() => {
    const pending = removing.current;
    if (!pending || visible.some(({ row }) => row.id === pending.id)) return;
    removing.current = null;
    if (document.activeElement !== document.body) return;
    const state = rows.find((row) => row.id === pending.id)?.state;
    const index = focusAfterRemove(pending.index, visible.length, state);
    if (index === undefined) return;
    if (index === null) onFocusComposer();
    else list.current?.querySelectorAll("li")[index]?.focus();
  }, [rows, visible, onFocusComposer]);

  if (!count && !loading && !readError) return null;
  const label = count === 1 ? "1 queued message" : `${count} queued messages`;
  return (
    <section
      aria-label={count ? label : "Message queue"}
      className={cn(
        "relative flex min-w-0 flex-col gap-(--space-sm)",
        sessionId &&
          !sessionId.startsWith("chat:") &&
          "max-h-[40dvh] min-h-0 overflow-y-auto",
      )}
    >
      <span className="sr-only" aria-live="polite">
        {count ? label : null}
      </span>
      {readError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          Dispatch could not read the queue.
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading ? (
        <span role="status" className="text-sm text-muted-foreground">
          Loading queued messages
        </span>
      ) : null}
      {held && (
        <Button
          size="sm"
          className="self-end"
          disabled={disabled}
          onClick={() => onSendQueue(held)}
        >
          <ArrowUp aria-hidden /> Send queue
        </Button>
      )}
      <ol ref={list} id={listId} className="flex flex-col gap-(--space-md)">
        {visible.map(({ row, presentation, otherSession }, index) => (
          <li
            key={row.id}
            tabIndex={-1}
            aria-posinset={index + 1}
            aria-setsize={count}
            className="flex min-w-0 flex-col items-end gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <div
              className={cn(
                "flex max-w-4/5 flex-col gap-1 rounded-2xl border p-(--space-md) text-sm wrap-anywhere",
                row.state !== "failed"
                  ? "border-dashed border-muted-foreground/40 text-muted-foreground"
                  : presentation.copy
                    ? "border-(--status-stale)"
                    : "border-destructive",
              )}
            >
              <div
                className={cn(
                  "text-xs",
                  row.state === "failed" &&
                    (presentation.copy
                      ? "text-(--status-stale)"
                      : "text-destructive-text"),
                )}
              >
                <strong>{presentation.label}</strong>
                {presentation.detail && `: ${presentation.detail}`}
              </div>
              {otherSession && row.state === "sending" && (
                <p className="text-xs">
                  This message belongs to another session. Open that session to
                  check delivery.
                </p>
              )}
              {otherSession && row.state !== "sending" && (
                <p className="text-xs">
                  This message belongs to another session. Switch to that
                  session to send it, or remove it here.
                </p>
              )}
              {row.text && <p className="whitespace-pre-wrap">{row.text}</p>}
              {row.files.map((file, i) => (
                <span key={i} className="flex items-center gap-1 text-xs">
                  <Paperclip aria-hidden className="size-3 shrink-0" />
                  {file.name}
                </span>
              ))}
            </div>
            {row.state !== "sending" && (
              <div className="flex flex-wrap justify-end">
                {!otherSession && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onSend(row)}
                  >
                    <ArrowUp aria-hidden />
                    {presentation.send}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onBlur={() => {
                    if (removing.current?.id === row.id)
                      removing.current = null;
                  }}
                  onClick={(event) => {
                    if (event.currentTarget === document.activeElement)
                      removing.current = { id: row.id, index };
                    onRemove(row);
                  }}
                >
                  <X aria-hidden />
                  Remove
                </Button>
                {presentation.copy && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onCopy(row.text)}
                  >
                    <Copy aria-hidden />
                    Copy
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {collapsible && (
        <Button
          variant="ghost"
          size="sm"
          className="self-end"
          aria-expanded={expanded}
          aria-controls={listId}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show fewer" : `Show all ${count} queued`}
          <ChevronDown aria-hidden className={cn(expanded && "rotate-180")} />
        </Button>
      )}
    </section>
  );
}
