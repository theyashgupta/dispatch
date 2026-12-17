import {
  SESSION_STATES,
  type SessionTone,
} from "../../../shared/session-states.js";
import type { SupervisorState } from "../../../shared/types.js";
import { cn } from "@/lib/utils";

const LAMP_DOT: Record<SessionTone, string> = {
  neutral: "bg-(--status-running)",
  muted: "bg-(--status-idle)",
  attention: "bg-(--status-waiting)",
  success: "bg-(--status-stopped)",
  error: "bg-(--status-errored)",
};

type SessionLampProps = (
  | { state: SupervisorState }
  | { label: string; tone: SessionTone }
) & {
  prefix?: string;
  count?: number;
  pulse?: boolean;
  title?: string;
};

export function SessionLamp(props: SessionLampProps) {
  const { label, tone } =
    "state" in props ? SESSION_STATES[props.state] : props;
  const { prefix, count, pulse = false } = props;
  return (
    <span
      data-testid="session-lamp"
      title={
        props.title ??
        (count === undefined ? label : `${label}, ${count} sessions`)
      }
      className="inline-flex items-center gap-1.5 font-mono text-mono whitespace-nowrap"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          LAMP_DOT[tone],
          pulse && "motion-safe:animate-pulse",
        )}
      />
      {prefix != null && (
        <span className="text-muted-foreground">{`${prefix} ·`}</span>
      )}
      <span
        className={
          tone === "error" ? "text-destructive-text" : "text-foreground"
        }
      >
        {label === SESSION_STATES.released.label ? label : label.toLowerCase()}
      </span>
      {count === undefined ? null : (
        <span className="text-muted-foreground">{count}</span>
      )}
    </span>
  );
}
