import { useState } from "react";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";

interface ChatErrorBannerProps {
  events: readonly ChatEvent[];
  agentLabel?: string;
}

/**
 * A new user message makes earlier errors irrelevant to the composer.
 *
 * @remarks Adapted from T3 Code ThreadErrorBanner (MIT).
 */
function latestTurnError(events: readonly ChatEvent[]) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === "user") break;
    if (event.type === "error") return event;
  }
  return null;
}

export function ChatErrorBanner({ events, agentLabel }: ChatErrorBannerProps) {
  const [dismissed, setDismissed] = useState<string>();
  const latest = latestTurnError(events);
  if (!latest || latest.id === dismissed) return null;
  return (
    <div
      role="alert"
      className="flex min-w-0 items-start gap-(--space-sm) rounded-md bg-danger-soft px-(--space-md) py-(--space-sm) text-sm text-destructive-text"
    >
      <div className="min-w-0 grow">
        <p>
          {agentLabel || "The agent"} reported an error. Try sending your
          message again.
        </p>
        <p className="max-h-24 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
          {latest.text}
        </p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={() => setDismissed(latest.id)}
      >
        Dismiss
      </Button>
    </div>
  );
}
