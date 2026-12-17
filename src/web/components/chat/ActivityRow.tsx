import { Asterisk, Terminal } from "lucide-react";
import type { SessionActivity } from "../../../shared/session-activity.js";
import type { SessionTone } from "../../../shared/session-states.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { activityView, stoppedLabel } from "../../../shared/chat-activity.js";
import { workingSince } from "../../../shared/chat-view.js";
import { useNow } from "@/components/ui/hooks/use-now";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatTimer } from "./ChatSubagentRow";

interface ActivityRowProps {
  working: boolean;
  events: readonly ChatEvent[];
  activity: SessionActivity | null | undefined;
  status: { label: string; tone: SessionTone } | null;
  summary: string | null;
}

const ROW =
  "flex min-h-6 items-center gap-1.5 px-0.5 text-base text-muted-foreground";

function Mark({ spin }: { spin: boolean }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center text-(--accent-text)">
      <Asterisk
        aria-hidden="true"
        className={
          spin
            ? "size-4 motion-safe:animate-spin motion-safe:[animation-duration:3s]"
            : "size-4"
        }
      />
    </span>
  );
}

function Working({
  events,
  activity,
  summary,
}: Omit<ActivityRowProps, "working" | "status">) {
  const now = useNow(true);
  const view = activityView(activity, events, now);
  const since = workingSince(events);
  const start = since === null ? Number.NaN : Date.parse(since);
  return (
    <div className="flex flex-col pt-(--space-xs) pb-(--space-sm) motion-safe:animate-fade-in">
      <div className={ROW}>
        <Mark spin />
        <span className="shrink-0 text-(--accent-text)">{`${view.word}…`}</span>
        {!Number.isNaN(start) && (
          <ChatTimer live elapsed={(at) => at - start} />
        )}
        {view.tokens !== null && (
          <span className="shrink-0">{`· ${view.tokens}`}</span>
        )}
        {view.thinking && <span className="shrink-0">· thinking</span>}
        {summary !== null && (
          <span className="min-w-0 truncate">{`· ${summary}`}</span>
        )}
        {view.quietMinutes !== null && (
          <span className="shrink-0 text-muted-foreground/70">
            {`· no output for ${view.quietMinutes} min`}
          </span>
        )}
      </div>
      {view.models.map((model, i) => (
        <div key={`${model.label}-${i}`} className={`${ROW} ps-7.5`}>
          <span className="min-w-0 truncate">{model.label}</span>
        </div>
      ))}
      {view.tool !== null && (
        <ChatDisclosure
          icon={<Terminal className="size-4" />}
          label={`Running ${view.tool.label}`}
        >
          {view.tool.detail === undefined ? null : (
            <pre className="max-h-48 overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
              {view.tool.detail}
            </pre>
          )}
        </ChatDisclosure>
      )}
    </div>
  );
}

export function ActivityRow({
  working,
  events,
  activity,
  status,
  summary,
}: ActivityRowProps) {
  const stopped = stoppedLabel(status);
  if (working && stopped === null) {
    return <Working events={events} activity={activity} summary={summary} />;
  }
  if (stopped === null && summary === null) return null;
  return (
    <div className={`${ROW} pt-(--space-xs) pb-(--space-sm)`}>
      <Mark spin={stopped === null} />
      <span className="min-w-0 truncate">
        {[stopped, summary].filter((part) => part !== null).join(" · ")}
      </span>
    </div>
  );
}
