import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  syncStatusView,
  type SyncSnapshot,
  type SyncTone,
} from "@/modules/shell/domain/sync-status";

interface SyncStatusProps {
  sync: SyncSnapshot;
  collapsed: boolean;
}

const DOT_TONE: Record<SyncTone, string> = {
  down: "bg-(--status-down)",
  reconnecting: "bg-(--accent)",
  stale: "bg-(--status-stale)",
  ok: "bg-(--status-ok)",
};

export function SyncStatus({ sync, collapsed }: SyncStatusProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const status = syncStatusView({ ...sync, now });
  if (status === null) return <div role="status" aria-live="polite" />;

  const line = (
    <div
      role="status"
      aria-live="polite"
      title={status.text}
      className={cn(
        "flex min-h-5 min-w-0 items-center overflow-hidden px-2 text-xs font-medium whitespace-nowrap",
        status.floating &&
          "pointer-events-none absolute inset-x-0 bottom-full mb-2.25 h-4 min-h-0 bg-sidebar",
        collapsed && "justify-center",
        sync.connection === "disconnected"
          ? "text-destructive-text"
          : "text-muted-foreground",
      )}
    >
      <span
        title={status.dotTitle}
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          !collapsed && "mr-1",
          DOT_TONE[status.tone],
        )}
      />
      <span className={collapsed ? "sr-only" : "min-w-0 truncate"}>
        {status.text}
      </span>
    </div>
  );

  return status.floating ? <div className="relative h-0">{line}</div> : line;
}
