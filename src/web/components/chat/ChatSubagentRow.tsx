import { memo } from "react";
import { Bot, FileText, Users } from "lucide-react";
import type { StreamAnswer } from "../../../shared/stream-session.js";
import type {
  SubagentState,
  ToolResult,
} from "../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { Markdown } from "@/components/markdown/Markdown";
import { Spinner } from "@/components/ui/spinner";
import type { ChatItem, SubagentCall } from "../../../shared/chat-groups.js";
import { shortDuration } from "../../../shared/chat-view.js";
import {
  subagentElapsedMs,
  subagentGroupElapsedMs,
  subagentState,
  subagentStatusLine,
} from "../../../shared/subagents.js";
import { useNow } from "@/components/ui/hooks/use-now";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatItemRow } from "./ChatWorkGroup";

type LocalAnswers = Readonly<Record<string, StreamAnswer>>;

const STATE_LABEL: Record<SubagentState, string> = {
  running: "Working",
  done: "Done",
  failed: "Failed",
};

const STATE_TONE: Record<SubagentState, string> = {
  running: "text-muted-foreground",
  done: "text-(--status-ok)",
  failed: "text-destructive-text",
};

export function ChatTimer({
  live,
  elapsed,
  now,
}: {
  live: boolean;
  now?: number;
  elapsed: (now: number) => number | null;
}) {
  const localNow = useNow(live && now === undefined);
  const ms = elapsed(now ?? localNow);
  return ms === null ? null : (
    <span className="shrink-0 text-muted-foreground tabular-nums">
      {shortDuration(ms)}
    </span>
  );
}

export function SubagentResult({ result }: { result: ToolResult }) {
  return (
    <div className="ms-8 flex min-w-0 flex-col gap-(--space-xs)">
      <div className="text-xs font-medium text-muted-foreground">
        {result.isError ? "Error" : "Result"}
      </div>
      {result.isError ? (
        <div className="text-sm wrap-anywhere whitespace-pre-wrap text-destructive-text">
          {result.text}
        </div>
      ) : (
        <div className="min-w-0 text-sm wrap-anywhere">
          <Markdown source={result.text} />
        </div>
      )}
    </div>
  );
}

interface RowProps {
  call: SubagentCall;
  live: boolean;
  openIds: ReadonlySet<string>;
  onOpenChange: (ids: string[], open: boolean) => void;
  localAnswers?: LocalAnswers;
}

export function ChatSubagentRow({
  call,
  live,
  openIds,
  onOpenChange,
  localAnswers,
}: RowProps) {
  const { event, steps } = call;
  const state = subagentState(event, live);
  const { description, agentType, prompt } = event.detail;
  const result = event.result;
  const promptKey = `prompt:${event.id}`;
  return (
    <ChatDisclosure
      tone={state === "failed" ? "error" : "muted"}
      icon={<Bot className="size-4" />}
      label={
        <>
          <span className="font-medium text-foreground">{description}</span>
          {agentType !== undefined && (
            <span className="ms-1.5 text-muted-foreground">{agentType}</span>
          )}
        </>
      }
      open={openIds.has(event.id)}
      onOpenChange={(next) => onOpenChange([event.id], next)}
      trailing={
        <>
          {state === "running" && <Spinner className="size-3.5" />}
          <span className={cn("shrink-0 text-sm", STATE_TONE[state])}>
            {STATE_LABEL[state]}
          </span>
          <ChatTimer
            live={state === "running"}
            elapsed={(now) => subagentElapsedMs(event, state, now)}
          />
        </>
      }
    >
      <ChatDisclosure
        icon={<FileText className="size-4" />}
        label="Prompt"
        open={openIds.has(promptKey)}
        onOpenChange={(next) => onOpenChange([promptKey], next)}
      >
        <div className="text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
          {prompt}
        </div>
      </ChatDisclosure>
      {steps.length > 0 && (
        <div className="-mx-(--space-sm) flex max-h-96 min-w-0 flex-col gap-(--space-sm) overflow-y-auto px-(--space-sm)">
          {steps.map((step) =>
            step.kind === "subagents" ? null : (
              <ChatItemRow
                key={step.id}
                item={step}
                openIds={openIds}
                onOpenChange={onOpenChange}
                localAnswers={localAnswers}
              />
            ),
          )}
        </div>
      )}
      {result !== undefined && state !== "running" && (
        <SubagentResult result={result} />
      )}
    </ChatDisclosure>
  );
}

interface SubagentsProps {
  item: Extract<ChatItem, { kind: "subagents" }>;
  live: boolean;
  openIds: ReadonlySet<string>;
  onOpenChange: (ids: string[], open: boolean) => void;
  localAnswers?: LocalAnswers;
}

function Subagents({
  item,
  live,
  openIds,
  onOpenChange,
  localAnswers,
}: SubagentsProps) {
  const rows = item.calls.map((call) => (
    <ChatSubagentRow
      key={call.event.id}
      call={call}
      live={live}
      openIds={openIds}
      onOpenChange={onOpenChange}
      localAnswers={localAnswers}
    />
  ));
  if (item.calls.length === 1) return rows[0];
  const states = item.calls.map((call) => ({
    event: call.event,
    state: subagentState(call.event, live),
  }));
  const running = states.some(({ state }) => state === "running");
  const groupKey = `subagents:${item.id}`;
  return (
    <ChatDisclosure
      icon={<Users className="size-4" />}
      label={
        <>
          <span className="font-medium text-foreground">
            {`${String(item.calls.length)} subagents`}
          </span>
          <span className="ms-1.5 text-muted-foreground">
            {subagentStatusLine(states.map(({ state }) => state))}
          </span>
        </>
      }
      open={openIds.has(groupKey)}
      onOpenChange={(next) => onOpenChange([groupKey], next)}
      trailing={
        <>
          {running && <Spinner className="size-3.5" />}
          <ChatTimer
            live={running}
            elapsed={(now) => subagentGroupElapsedMs(states, now)}
          />
        </>
      }
    >
      {rows}
    </ChatDisclosure>
  );
}

export const ChatSubagents = memo(Subagents);
