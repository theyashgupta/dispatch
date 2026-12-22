import type { ReactNode } from "react";
import {
  Bot,
  ClipboardList,
  FilePen,
  FileText,
  Globe,
  ListTodo,
  MessageCircleQuestion,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type {
  ChatEventBody,
  ToolDetail,
  ToolResult,
} from "../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { Markdown } from "@/components/markdown/Markdown";
import { CopyButton } from "@/components/CopyButton";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { runningToolLabel, toolRowLabel } from "../../../shared/chat-groups.js";
import { ChatDiff, ChatDiffStat } from "./ChatDiff";
import { ChatDisclosure } from "./ChatDisclosure";

type ToolEvent = Extract<ChatEventBody, { type: "tool" }>;

export const TOOL_ICON: Record<ToolDetail["kind"], LucideIcon> = {
  bash: SquareTerminal,
  read: FileText,
  edit: FilePen,
  search: Search,
  fetch: Globe,
  task: Bot,
  todos: ListTodo,
  question: MessageCircleQuestion,
  plan: ClipboardList,
  other: Wrench,
};

export const TOOL_HUE: Record<ToolDetail["kind"], string> = {
  bash: "text-(--icon-green)",
  read: "text-(--icon-blue)",
  edit: "text-(--icon-orange)",
  search: "text-(--icon-cyan)",
  fetch: "text-(--icon-teal)",
  task: "text-(--icon-indigo)",
  todos: "text-(--icon-yellow)",
  question: "text-(--icon-pink)",
  plan: "text-(--icon-purple)",
  other: "text-(--icon-gray)",
};

function ToolIcon({ detail, failed }: { detail: ToolDetail; failed: boolean }) {
  if (failed) {
    const Icon = TOOL_ICON[detail.kind];
    return <Icon className="size-4" />;
  }
  if (detail.kind === "read" || detail.kind === "edit") {
    return <FileTypeIcon path={detail.path} className="size-4" />;
  }
  const Icon = TOOL_ICON[detail.kind];
  return <Icon className={cn("size-4", TOOL_HUE[detail.kind])} />;
}

const MONO =
  "max-h-80 overflow-auto rounded-md border border-border bg-(--surface-inset) px-(--space-md) py-(--space-sm) font-mono text-sm leading-(--line-label) whitespace-pre-wrap wrap-anywhere";

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-(--space-xs)">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

function Output({ result }: { result: ToolResult | undefined }) {
  if (result === undefined) {
    return <div className="text-xs text-muted-foreground">No result yet.</div>;
  }
  return (
    <Section label={result.isError ? "Error" : "Output"}>
      <pre
        className={cn(
          MONO,
          "m-0",
          result.isError ? "text-destructive-text" : "text-foreground",
        )}
      >
        {result.text === "" ? "(no output)" : result.text}
      </pre>
      {result.truncated && (
        <div className="text-xs text-muted-foreground">
          This output was shortened for display.
        </div>
      )}
    </Section>
  );
}

export function ChatToolDetail({
  detail,
  result,
}: {
  detail: ToolDetail;
  result?: ToolResult;
}) {
  switch (detail.kind) {
    case "bash":
      return (
        <>
          <Section label={detail.description ?? "Command"}>
            <div className="group/copy relative min-h-9 rounded-md border border-border bg-(--surface-inset) pr-10">
              <pre className="relative m-0 max-h-80 overflow-x-auto px-3 py-2 font-mono text-sm whitespace-pre text-foreground">{`$ ${detail.command}`}</pre>
              <CopyButton source={detail} />
            </div>
          </Section>
          <Output result={result} />
        </>
      );
    case "read":
      return (
        <>
          <div className="font-mono text-sm wrap-anywhere">{detail.path}</div>
          <Output result={result} />
        </>
      );
    case "edit":
      return (
        <>
          {detail.hunks.length > 0 ? (
            <ChatDiff
              path={detail.path}
              added={detail.added}
              removed={detail.removed}
              hunks={detail.hunks}
              truncated={detail.truncated}
            />
          ) : (
            <div className="flex items-center gap-(--space-sm) font-mono text-sm">
              <span className="min-w-0 wrap-anywhere">{detail.path}</span>
              <ChatDiffStat added={detail.added} removed={detail.removed} />
            </div>
          )}
          {result?.isError === true && <Output result={result} />}
        </>
      );
    case "search":
      return (
        <>
          <div className="font-mono text-sm wrap-anywhere">
            {detail.path === undefined
              ? detail.pattern
              : `${detail.pattern} in ${detail.path}`}
          </div>
          <Output result={result} />
        </>
      );
    case "fetch":
      return (
        <>
          <div className="font-mono text-sm wrap-anywhere">{detail.target}</div>
          <Output result={result} />
        </>
      );
    case "task":
      return (
        <>
          <Section
            label={
              detail.agentType === undefined
                ? detail.description
                : `${detail.description} (${detail.agentType})`
            }
          >
            <div className={cn(MONO, "font-sans text-sm text-foreground")}>
              {detail.prompt}
            </div>
          </Section>
          {result === undefined || result.isError ? (
            <Output result={result} />
          ) : (
            <Section label="Result">
              <div className="min-w-0 text-sm wrap-anywhere">
                <Markdown source={result.text} />
              </div>
            </Section>
          )}
        </>
      );
    case "todos":
      return (
        <ul className="m-0 flex list-none flex-col gap-(--space-xs) p-0">
          {detail.todos.map((todo, i) => (
            <li key={i} className="flex items-start gap-(--space-sm) text-sm">
              <Checkbox
                checked={todo.status === "completed"}
                disabled
                aria-label={todo.content}
                className="mt-0.5 disabled:opacity-100"
              />
              <span
                className={cn(
                  "min-w-0 wrap-anywhere",
                  todo.status === "completed" &&
                    "text-muted-foreground line-through",
                  todo.status === "in_progress" &&
                    "font-medium text-foreground",
                )}
              >
                {todo.content}
              </span>
            </li>
          ))}
        </ul>
      );
    case "question":
      return (
        <>
          {detail.questions.map((q, i) => (
            <Section
              key={i}
              label={
                q.multiSelect ? "Question, several answers allowed" : "Question"
              }
            >
              <div className="text-sm text-foreground">{q.question}</div>
              <ul className="m-0 flex list-disc flex-col gap-0.5 pl-(--space-lg) text-sm text-muted-foreground">
                {q.options.map((option, j) => (
                  <li key={j}>{option}</li>
                ))}
              </ul>
            </Section>
          ))}
          {result !== undefined && <Output result={result} />}
        </>
      );
    case "plan":
      return (
        <div className="min-w-0 text-sm wrap-anywhere">
          <Markdown source={detail.plan} />
        </div>
      );
    case "other":
      return (
        <>
          {detail.input !== "" && (
            <Section label="Input">
              <pre className={cn(MONO, "m-0 text-foreground")}>
                {detail.input}
              </pre>
            </Section>
          )}
          <Output result={result} />
        </>
      );
  }
}

export function ChatToolRow({
  event,
  running,
}: {
  event: ToolEvent;
  running: boolean;
}) {
  const failed = event.result?.isError === true;
  return (
    <ChatDisclosure
      tone={failed ? "error" : "muted"}
      icon={<ToolIcon detail={event.detail} failed={failed} />}
      label={running ? runningToolLabel(event) : toolRowLabel(event)}
      trailing={
        running ? (
          <Spinner className="size-3.5" />
        ) : event.detail.kind === "edit" ? (
          <ChatDiffStat
            added={event.detail.added}
            removed={event.detail.removed}
          />
        ) : undefined
      }
    >
      <ChatToolDetail detail={event.detail} result={event.result} />
    </ChatDisclosure>
  );
}
