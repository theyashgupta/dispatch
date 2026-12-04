import type { ReactNode } from "react";
import type { Card } from "../../../../shared/types.js";
import type { SessionTone } from "../../../../shared/session-states.js";
import { cn } from "@/lib/utils";
import { SessionLamp } from "@/components/badges/SessionLamp";
import {
  sessionFlowStage,
  type SessionFlowState,
} from "@/modules/detail/domain/session-flow";

const LAMP_TONE: Record<SessionFlowState, SessionTone> = {
  idle: "muted",
  working: "neutral",
  waiting: "attention",
  done: "success",
  lost: "error",
  stopped: "muted",
  failed: "error",
};

interface SessionFlowRowProps {
  card: Card;
  switcher?: ReactNode;
  account?: ReactNode;
  trailing?: ReactNode;
  children?: ReactNode;
}

export function SessionFlowRow({
  card,
  switcher,
  account,
  trailing,
  children,
}: SessionFlowRowProps) {
  const { stage, state } = sessionFlowStage(card);
  return (
    <div className="flex flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs) border-b border-border px-(--space-lg) py-(--space-sm)">
      <div className="flex min-w-0 flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs)">
        <SessionLamp
          label={state}
          tone={LAMP_TONE[state]}
          prefix={stage}
          pulse={state === "working"}
          title={`Session: ${stage} ${state}`}
        />
        {switcher}
        {account}
      </div>
      {children != null && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-end gap-(--space-sm)",
            trailing == null && "ml-auto",
          )}
        >
          {children}
        </div>
      )}
      {trailing}
    </div>
  );
}
