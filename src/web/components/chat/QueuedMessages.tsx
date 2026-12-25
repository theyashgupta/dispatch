import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Copy, Paperclip, X } from "lucide-react";
import type { QueueRow } from "../../../shared/chat-queue.js";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { focusAfterRemove, queuePreview } from "./queued-messages";

interface QueuedMessagesProps {
  agentLabel?: string;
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

  if (!count) return null;
  const label = count === 1 ? "1 queued message" : `${count} queued messages`;
  return (
    <section
      aria-label={label}
      className="relative flex min-w-0 flex-col gap-(--space-sm)"
    >
      <span className="sr-only" aria-live="polite">
        {label}
      </span>
      {held && (
        <Button
          size="sm"
          className="self-end"
          onClick={() => onSendQueue(held)}
        >
          <ArrowUp aria-hidden /> Send queue
        </Button>
      )}
      <ol ref={list} id={listId} className="flex flex-col gap-(--space-md)">
        {visible.map(({ row, presentation }, index) => (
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
              {row.text && <p className="whitespace-pre-wrap">{row.text}</p>}
              {row.files.map((file, i) => (
                <span key={i} className="flex items-center gap-1 text-xs">
                  <Paperclip aria-hidden className="size-3 shrink-0" />
                  {file.name}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap justify-end">
              <Button variant="ghost" size="sm" onClick={() => onSend(row)}>
                <ArrowUp aria-hidden />
                {presentation.send}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onBlur={() => {
                  if (removing.current?.id === row.id) removing.current = null;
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
