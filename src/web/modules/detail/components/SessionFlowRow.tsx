import type { ReactNode } from "react";
import type { Card } from "../../../../shared/types.js";
import { cn } from "@/lib/utils";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { sessionFlowLamp } from "@/modules/detail/domain/session-flow";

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
  const lamp = sessionFlowLamp(card);
  return (
    <div className="flex flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs) border-b border-border px-(--space-lg) py-(--space-sm)">
      <div className="flex min-w-0 flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs)">
        <SessionLamp
          label={lamp.label}
          tone={lamp.tone}
          prefix={lamp.prefix}
          pulse={lamp.pulse}
          title={`Session: ${lamp.prefix} ${lamp.label.toLowerCase()}`}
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
