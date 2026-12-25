import { isStoppedTurn } from "./transcript-events.js";
import type { SessionAttachment } from "./session-attachments.js";
import type { ToolWork } from "./session-activity.js";
import type {
  ChatEvent,
  ChatEventBody,
  ToolDetail,
} from "./transcript-events.js";
import { isSubagentCall, subagentState, type TaskEvent } from "./subagents.js";

type ToolChatEvent = Extract<ChatEvent, { type: "tool" }>;

export type WorkChatEvent =
  | ToolChatEvent
  | Extract<ChatEvent, { type: "thinking" }>;

export interface ChatWorkGroup {
  kind: "group";
  id: string;
  ids: string[];
  events: WorkChatEvent[];
  summary: string;
  runningIds: string[];
  failedCount: number;
}

export interface SubagentCall {
  event: TaskEvent;
  steps: ChatItem[];
}

export type ChatItem =
  | {
      kind: "event";
      id: string;
      ids: string[];
      event: ChatEvent;
      running: boolean;
    }
  | ChatWorkGroup
  | { kind: "subagents"; id: string; ids: string[]; calls: SubagentCall[] };

type ToolAction = Exclude<ToolDetail["kind"], "todos" | "question" | "plan">;

const NO_REPLY = "No response requested.";

const STANDALONE_KINDS: ReadonlySet<ToolDetail["kind"]> = new Set([
  "question",
  "plan",
  "todos",
]);

function isWorkEvent(event: ChatEvent): event is WorkChatEvent {
  if (event.type === "thinking") return true;
  return event.type === "tool" && !STANDALONE_KINDS.has(event.detail.kind);
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function actionLabel(action: ToolAction, count: number): string {
  switch (action) {
    case "bash":
      return `Ran ${counted(count, "command", "commands")}`;
    case "read":
      return `Read ${counted(count, "file", "files")}`;
    case "edit":
      return `Edited ${counted(count, "file", "files")}`;
    case "search":
      return `Searched ${counted(count, "time", "times")}`;
    case "fetch":
      return `Fetched ${counted(count, "page", "pages")}`;
    case "task":
      return `Ran ${counted(count, "agent", "agents")}`;
    case "other":
      return `Used ${counted(count, "tool", "tools")}`;
  }
}

function actionPriority(action: ToolAction): number {
  if (action === "bash" || action === "edit" || action === "task") return 0;
  return action === "other" ? 2 : 1;
}

function actionCount(action: ToolAction, tools: ToolChatEvent[]): number {
  if (action !== "read" && action !== "edit") return tools.length;
  return new Set(
    tools.map((tool) => ("path" in tool.detail ? tool.detail.path : tool.id)),
  ).size;
}

/**
 * The summary line of a work group, such as "Ran 3 commands, edited 2 files, 1 other action".
 *
 * @remarks
 * Adapted from T3 Code `packages/client-runtime/src/work-log/presentation.ts` (summarizeToolGroup), MIT.
 * The two top ranked actions show in the order they first ran, and the rest fold into an other count.
 */
export function summarizeWorkGroup(events: WorkChatEvent[]): string {
  const tools = events.filter(
    (event): event is ToolChatEvent => event.type === "tool",
  );
  if (tools.length === 0) {
    return events.length === 1 ? "Thought" : `Thought ${events.length} times`;
  }
  const byAction = new Map<ToolAction, ToolChatEvent[]>();
  for (const tool of tools) {
    const action = tool.detail.kind as ToolAction;
    const list = byAction.get(action);
    if (list === undefined) byAction.set(action, [tool]);
    else list.push(tool);
  }
  const ranked = [...byAction].map(([action, list], index) => ({
    action,
    list,
    index,
  }));
  const selected = ranked
    .sort(
      (a, b) =>
        actionPriority(a.action) - actionPriority(b.action) ||
        a.index - b.index,
    )
    .slice(0, 2)
    .sort((a, b) => a.index - b.index);
  const labels = selected.map(({ action, list }) =>
    actionLabel(action, actionCount(action, list)),
  );
  const rest =
    tools.length - selected.reduce((sum, { list }) => sum + list.length, 0);
  if (rest > 0) labels.push(counted(rest, "other action", "other actions"));
  return labels
    .map((label, i) =>
      i === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1),
    )
    .join(", ");
}

/**
 * The label of one tool row.
 *
 * @remarks An edit summary ends in its `+n -m` counts, which the row already shows as a colored stat, so the label drops that exact suffix.
 */
export function toolRowLabel(
  event: Extract<ChatEventBody, { type: "tool" }>,
): string {
  const label = event.summary === "" ? event.name : event.summary;
  if (event.detail.kind !== "edit") return label;
  const stat = ` +${event.detail.added} -${event.detail.removed}`;
  return label.endsWith(stat) ? label.slice(0, -stat.length) : label;
}

function awaitingResult(event: ChatEvent): boolean {
  return event.type === "tool" && event.result === undefined;
}

function shortInput(input: string): string {
  const text = input.trim();
  const short = text.split(/\r?\n/, 1)[0].slice(0, 160);
  return short === text ? short : short + "…";
}

function toolWork(detail: ToolDetail): ToolWork | null {
  if (detail.kind === "bash") return { kind: "command", input: detail.command };
  if (detail.kind === "read" || detail.kind === "edit")
    return { kind: detail.kind, input: detail.path };
  return null;
}

export function runningToolLabel(
  event: Extract<ChatEventBody, { type: "tool" }>,
): string {
  const work = toolWork(event.detail);
  if (work?.input.trim()) return `${event.name} ${shortInput(work.input)}`;
  const label = toolRowLabel(event);
  return label.startsWith(event.name) ? label : `${event.name} ${label}`;
}

export function workSummary(work: ToolWork): string {
  const input = shortInput(work.input);
  switch (work.kind) {
    case "command":
      return `Running ${input || "command"}`;
    case "read":
      return `Reading ${input || "file"}`;
    case "edit":
      return `Editing ${input || "file"}`;
  }
}

function runningSummary(event: ToolChatEvent, activity?: string): string {
  const work = toolWork(event.detail);
  if (activity && !work?.input.trim()) return activity;
  return work ? workSummary(work) : `Running ${runningToolLabel(event)}`;
}

function workGroup(events: WorkChatEvent[], trailing: boolean): ChatWorkGroup {
  const ids = events.map((event) => event.id);
  const runningIds = trailing
    ? events.filter(awaitingResult).map((event) => event.id)
    : [];
  const latest = events
    .filter(
      (event): event is ToolChatEvent =>
        event.type === "tool" && runningIds.includes(event.id),
    )
    .at(-1);
  return {
    kind: "group",
    id: ids[0] ?? "",
    ids,
    events,
    summary:
      latest === undefined
        ? summarizeWorkGroup(events)
        : runningSummary(latest),
    runningIds,
    failedCount: events.filter(
      (event) => event.type === "tool" && event.result?.isError === true,
    ).length,
  };
}

/**
 * The items of one flow of events.
 *
 * @remarks A subagent call ends a work run, so its steps never fold into the parent's group. A tool with no result counts as running only in the last run of a live session, because a later event or a finished session means its result never came.
 */
function flowItems(
  events: ChatEvent[],
  active: boolean,
  children: ReadonlyMap<string, ChatEvent[]>,
  live = active,
  separateFailures = false,
): ChatItem[] {
  const items: ChatItem[] = [];
  let run: WorkChatEvent[] = [];
  let calls: TaskEvent[] = [];
  const single = (event: ChatEvent, trailing: boolean): ChatItem => ({
    kind: "event",
    id: event.id,
    ids: [event.id],
    event,
    running: active && trailing && awaitingResult(event),
  });
  const flush = (trailing: boolean) => {
    if (run.length > 1) items.push(workGroup(run, active && trailing));
    else for (const event of run) items.push(single(event, trailing));
    run = [];
    if (calls.length === 0) return;
    const built = calls.map((event) => {
      const own = children.get(event.id) ?? [];
      const running = live && subagentState(event, live) === "running";
      return { event, steps: flowItems(own, running, new Map()), own };
    });
    items.push({
      kind: "subagents",
      id: calls[0].id,
      ids: built.flatMap(({ event, own }) => [
        event.id,
        ...own.map((e) => e.id),
      ]),
      calls: built.map(({ event, steps }) => ({ event, steps })),
    });
    calls = [];
  };
  let trailingStart = events.length;
  while (trailingStart > 0) {
    const previous = events[trailingStart - 1];
    if (!isWorkEvent(previous) || isSubagentCall(previous)) break;
    trailingStart--;
  }
  events.forEach((event, i) => {
    if (isSubagentCall(event)) {
      if (run.length > 0) flush(false);
      calls.push(event);
      return;
    }
    if (separateFailures && event.type === "tool" && event.result?.isError) {
      flush(i >= trailingStart);
      items.push(single(event, false));
      return;
    }
    if (isWorkEvent(event)) {
      if (calls.length > 0) flush(false);
      run.push(event);
      return;
    }
    flush(false);
    items.push(single(event, i === events.length - 1));
  });
  flush(true);
  return items;
}

/**
 * The events without the turns that end in "No response requested.", the reply to a background task notice.
 *
 * @remarks The thinking and empty assistant text right before that reply belong only to it, so they hide too.
 */
export function hideNoReplyTurns(events: ChatEvent[]): ChatEvent[] {
  const hidden = new Set<number>();
  events.forEach((event, i) => {
    if (event.type === "assistant" && event.partial && !event.text.trim()) {
      hidden.add(i);
      return;
    }
    if (
      (event.type !== "assistant" && event.type !== "error") ||
      event.text.trim() !== NO_REPLY
    )
      return;
    hidden.add(i);
    for (let j = i - 1; j >= 0; j--) {
      const prev = events[j];
      const quiet =
        prev.type === "thinking" ||
        (prev.type === "assistant" && prev.text.trim() === "");
      if (!quiet || prev.parent !== event.parent) break;
      hidden.add(j);
    }
  });
  return hidden.size === 0 ? events : events.filter((_, i) => !hidden.has(i));
}

/**
 * The events with the text of a send in flight as a last "pending-send" user row.
 *
 * @remarks The row hides once a user event after `pending.after` carries the same text, so a send whose transcript row streams in before the reply does not show twice.
 */
export function withPendingSend(
  events: ChatEvent[],
  pending: {
    text: string;
    after: number;
    attachments?: SessionAttachment[];
  } | null,
): ChatEvent[] {
  if (pending === null) return events;
  const text = pending.text.trim();
  const landed = events.some(
    (e) =>
      e.type === "user" &&
      e.seq > pending.after &&
      e.text.trim() === text &&
      (!pending.attachments?.length ||
        pending.attachments.length === e.attachments?.length),
  );
  if (landed) return events;
  return [
    ...events,
    {
      id: "pending-send",
      seq: (events.at(-1)?.seq ?? 0) + 1,
      type: "user",
      text: pending.text,
      ...(pending.attachments?.length && { attachments: pending.attachments }),
    },
  ];
}

/**
 * The timeline items: each maximal run of tool and thinking events folds into one work group.
 *
 * @remarks
 * Adapted from T3 Code `apps/web/src/components/chat/TimelineWorkGroupRows.tsx` (work group rows), MIT.
 * Question, plan and todos tools break a run and show alone, and a run of one stays a plain row.
 * An event with a `parent` becomes a step of that subagent call; one whose call is not loaded stays hidden until Load earlier brings it.
 */
export function groupChatEvents(
  events: ChatEvent[],
  active: boolean,
  live = active,
  separateFailures = false,
): ChatItem[] {
  const top: ChatEvent[] = [];
  const children = new Map<string, ChatEvent[]>();
  for (const event of events) {
    if (event.parent === undefined) {
      top.push(event);
      continue;
    }
    const list = children.get(event.parent);
    if (list === undefined) children.set(event.parent, [event]);
    else list.push(event);
  }
  return flowItems(top, active, children, live, separateFailures);
}

export function openGroupIds(
  items: readonly ChatItem[],
  active: boolean,
  choices: ReadonlyMap<string, boolean>,
  live = active,
): ReadonlySet<string> {
  const open = new Set<string>();
  for (const [id, expanded] of choices) if (expanded) open.add(id);
  function openLatest(flow: readonly ChatItem[]) {
    let latest = true;
    for (let i = flow.length - 1; i >= 0; i--) {
      const item = flow[i];
      if (item.kind === "event") {
        const { event } = item;
        if (event.type === "notice") continue;
        if (event.type === "tool" && STANDALONE_KINDS.has(event.detail.kind))
          continue;
      }
      if (
        item.kind === "group" &&
        (latest || item.runningIds.length > 0) &&
        !item.ids.some((id) => choices.has(id))
      )
        open.add(item.id);
      latest = false;
    }
  }
  if (active) openLatest(items);
  if (!live) return open;
  for (const item of items) {
    if (item.kind !== "subagents") continue;
    for (const call of item.calls) {
      if (subagentState(call.event, live) === "running") openLatest(call.steps);
    }
  }
  return open;
}

export function pendingToolLabel(
  events: readonly ChatEvent[],
  activity?: string,
): string | null {
  let latest: ToolChatEvent | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.parent !== undefined || event.type === "thinking") continue;
    if (event.type !== "tool" || isSubagentCall(event)) break;
    if (!isWorkEvent(event)) {
      if (!latest && awaitingResult(event))
        return runningSummary(event, activity);
      break;
    }
    if (event.result !== undefined) continue;
    if (latest) return runningSummary(latest);
    latest = event;
  }
  return latest ? runningSummary(latest, activity) : (activity ?? null);
}

type FileEdit = Extract<ToolDetail, { kind: "edit" }>;

interface TurnFold {
  label: string;
  hidden: string[];
  key: string;
  ids: string[];
  added: number;
  removed: number;
  files?: () => FileEdit[];
  footer?: string;
  cost?: number;
}

function turnFiles(edits: FileEdit[]) {
  const files = new Map<string, FileEdit>();
  for (const edit of edits) {
    const previous = files.get(edit.path);
    if (!previous) files.set(edit.path, { ...edit, hunks: [...edit.hunks] });
    else {
      previous.added += edit.added;
      previous.removed += edit.removed;
      previous.hunks.push(...edit.hunks);
      previous.truncated ||= edit.truncated;
    }
  }
  return [...files.values()];
}

/**
 * Use finer precision for short turns and round before switching units.
 *
 * @remarks Adapted from T3 Code packages/shared/src/orchestrationTimingCopy.ts (MIT).
 */
function foldDuration(ms: number) {
  if (ms < 1000) return `${Math.max(1, ms)}ms`;
  if (ms < 10000) return `${Math.round(ms / 100) / 10}s`;
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  if (!hours) return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
  if (minutes) return `${hours}h ${minutes}m ${seconds}s`;
  return seconds ? `${hours}h ${seconds}s` : `${hours}h`;
}

/**
 * Keep the final answer and actionable rows readable when a turn settles.
 *
 * @remarks Adapted from T3 Code apps/web/src/components/chat/MessagesTimeline.logic.ts (MIT).
 */
export function deriveTurnFolds(
  events: ChatEvent[],
  active: boolean,
  live: boolean,
) {
  const folds = new Map<string, TurnFold>();
  const hasTurnEnds = events.some((event) => event.type === "turn");
  const top = events.filter(
    (event) => event.parent === undefined && !event.id.startsWith("queue-"),
  );
  const pending = top.at(-1)?.id === "pending-send";
  if (pending) top.pop();
  let remainingUsers = top.reduce(
    (count, event) => (event.type === "user" ? count + 1 : count),
    0,
  );
  const children = new Map<string, ChatEvent[]>();
  for (const event of events) {
    if (event.parent === undefined) continue;
    const steps = children.get(event.parent) ?? [];
    steps.push(event);
    children.set(event.parent, steps);
  }
  let turn: ChatEvent[] = [];
  function finish(reason: "boundary" | "user" | "tail") {
    const first = turn[0];
    const last = turn.at(-1);
    if (!first || !last) return;
    if (reason === "user" && hasTurnEnds && active) return;
    if (reason === "tail") {
      if (
        hasTurnEnds ||
        (live && turn.some(awaitingResult)) ||
        turn.some((e) => e.type === "assistant" && e.partial && !e.ended)
      )
        return;
      if (active && !(pending && last.type === "assistant" && last.text.trim()))
        return;
    }
    const key =
      "fold:" +
      (first.type !== "user" && reason === "boundary" ? last.id : first.id);
    const stopped = isStoppedTurn(last);
    const visible = hideNoReplyTurns(turn);
    const answer = visible.filter((e) => e.type === "assistant").at(-1);
    const hidden = visible
      .filter((e) => {
        if (e.type === "assistant") return e !== answer;
        if (e.type === "thinking") return true;
        if (
          e.type !== "tool" ||
          e.result?.isError ||
          STANDALONE_KINDS.has(e.detail.kind)
        )
          return false;
        if (isSubagentCall(e))
          return (
            subagentState(e, live) === "done" &&
            !children
              .get(e.id)
              ?.some(
                (step) =>
                  step.type === "error" ||
                  (step.type === "tool" &&
                    (step.result?.isError ||
                      STANDALONE_KINDS.has(step.detail.kind))),
              )
          );
        return true;
      })
      .map((e) => e.id);
    const edits: FileEdit[] = [];
    let added = 0;
    let removed = 0;
    function collect(event: ChatEvent) {
      if (
        event.type !== "tool" ||
        event.detail.kind !== "edit" ||
        event.result?.isError
      )
        return;
      edits.push(event.detail);
      added += event.detail.added;
      removed += event.detail.removed;
    }
    for (const event of turn) {
      collect(event);
      children.get(event.id)?.forEach(collect);
    }
    if (!hidden.length && !edits.length) return;
    const start = Date.parse(first.at ?? "");
    let end = -Infinity;
    for (const event of turn.slice(1)) {
      for (const at of [
        event.at,
        event.type === "tool" ? event.result?.at : undefined,
      ]) {
        if (at === undefined) continue;
        const time = Date.parse(at);
        if (time >= start) end = Math.max(time, end);
      }
    }
    const footer = last.type === "turn" ? last : undefined;
    const duration =
      footer?.durationMs !== undefined
        ? foldDuration(footer.durationMs)
        : Number.isFinite(end)
          ? foldDuration(end - start)
          : null;
    const label = stopped
      ? duration
        ? `You stopped after ${duration}`
        : "You stopped this response"
      : duration
        ? `Worked for ${duration}`
        : "Worked";
    folds.set(visible[0]?.id ?? first.id, {
      label,
      hidden,
      key,
      ids: turn.map((event) => "fold:" + event.id),
      added,
      removed,
      files: edits.length ? () => turnFiles(edits) : undefined,
      footer: footer?.id,
      cost: footer?.costUsd,
    });
  }
  for (const event of top) {
    if (event.type === "user") {
      finish("user");
      remainingUsers--;
      turn = [];
    }
    if (!remainingUsers && isStoppedTurn(event)) return folds;
    turn.push(event);
    if (
      event.type === "turn" ||
      event.type === "context_cleared" ||
      isStoppedTurn(event)
    ) {
      finish("boundary");
      turn = [];
    }
  }
  finish("tail");
  return folds;
}
