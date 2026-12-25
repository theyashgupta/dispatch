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
  events.forEach((event, i) => {
    if (isSubagentCall(event)) {
      if (run.length > 0) flush(false);
      calls.push(event);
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
    midTurn?: boolean;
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
      ...(pending.midTurn !== undefined && { midTurn: pending.midTurn }),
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
  return flowItems(top, active, children, live);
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
    for (let i = flow.length - 1; i >= 0; i--) {
      const item = flow[i];
      if (item.kind === "event") {
        const { event } = item;
        if (event.type === "notice") continue;
        if (event.type === "tool" && STANDALONE_KINDS.has(event.detail.kind))
          continue;
      }
      if (item.kind === "group" && !item.ids.some((id) => choices.has(id)))
        open.add(item.id);
      return;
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
