import {
  SESSION_STATES,
  type SessionTone,
} from "../../../shared/session-states.js";
import type { SupervisorState } from "../../../shared/types.js";

const LAMP_DOT: Record<SessionTone, string> = {
  neutral: "bg-(--status-running)",
  muted: "bg-(--status-idle)",
  attention: "bg-(--status-waiting)",
  success: "bg-(--status-stopped)",
  error: "bg-(--status-errored)",
};

interface SessionLampProps {
  state: SupervisorState;
  count?: number;
}

export function SessionLamp({ state, count }: SessionLampProps) {
  const { label, tone } = SESSION_STATES[state];
  return (
    <span
      title={label}
      className="inline-flex items-center gap-1.5 font-mono text-mono whitespace-nowrap text-foreground"
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${LAMP_DOT[tone]}`}
      />
      {label.toLowerCase()}
      {count === undefined ? null : (
        <span className="text-muted-foreground">{count}</span>
      )}
    </span>
  );
}
