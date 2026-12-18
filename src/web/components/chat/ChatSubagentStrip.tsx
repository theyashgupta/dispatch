import { useState } from "react";
import { Bot, Users } from "lucide-react";
import type {
  ChatEvent,
  SubagentState,
} from "../../../shared/transcript-events.js";
import {
  subagentElapsedMs,
  subagentStrip,
  type TaskEvent,
} from "../../../shared/subagents.js";
import { useNow } from "@/components/ui/hooks/use-now";
import { Spinner } from "@/components/ui/spinner";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatTimer, SubagentResult } from "./ChatSubagentRow";

const labels = { running: "Running", done: "Finished", failed: "Failed" };

interface StripAgentProps {
  event: TaskEvent;
  state: SubagentState;
  now: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function StripAgent({
  event,
  state,
  now,
  open,
  onOpenChange,
}: StripAgentProps) {
  return (
    <ChatDisclosure
      icon={<Bot className="size-4" />}
      label={event.detail.description || event.summary}
      tone={state === "failed" ? "error" : "muted"}
      open={open}
      onOpenChange={onOpenChange}
      trailing={
        <>
          <span className="shrink-0 text-sm">{labels[state]}</span>
          <ChatTimer
            live={false}
            now={now}
            elapsed={(time) => subagentElapsedMs(event, state, time)}
          />
        </>
      }
    >
      <div className="text-xs font-medium text-muted-foreground">Prompt</div>
      <div className="text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
        {event.detail.prompt}
      </div>
      {state !== "running" && event.result && (
        <SubagentResult result={event.result} />
      )}
    </ChatDisclosure>
  );
}

interface ChatSubagentStripProps {
  events: readonly ChatEvent[];
  live: boolean;
}

export function ChatSubagentStrip({ events, live }: ChatSubagentStripProps) {
  const [clock, setClock] = useState<{
    active: boolean;
    pausedAt: number | null;
  }>({ active: true, pausedAt: null });
  const [observed, setObserved] = useState(() => new Map<string, number>());
  const [selected, setSelected] = useState<string | null>(null);
  const now = useNow(clock.active);
  const strip = subagentStrip(events, live, now, observed);
  if (!strip) {
    if (clock.active) setClock({ active: false, pausedAt: now });
    return null;
  }
  if (!clock.active) setClock({ ...clock, active: true });
  const missing = strip.rows.filter(
    (row) => row.observedEnd !== undefined && !observed.has(row.event.id),
  );
  if (missing.length && now !== clock.pausedAt) {
    const next = new Map(observed);
    for (const row of missing) next.set(row.event.id, now);
    setObserved(next);
  }
  return (
    <div className="min-h-0 min-w-0 overflow-y-auto">
      <ChatDisclosure
        label={<span aria-live="polite">{strip.label}</span>}
        icon={strip.running ? <Spinner /> : <Users className="size-4" />}
        contentClassName="ms-0 max-h-48 overflow-y-auto"
      >
        {strip.rows.map(({ event, state }) => (
          <StripAgent
            key={event.id}
            event={event}
            state={state}
            now={now}
            open={selected === event.id}
            onOpenChange={(open) => setSelected(open ? event.id : null)}
          />
        ))}
      </ChatDisclosure>
    </div>
  );
}
