import type { SessionAttachment } from "./session-attachments.js";
import type { SessionUsage } from "./types.js";

export const TRANSCRIPT_TEXT_MAX = 64 * 1024;
export const TRANSCRIPT_PAGE_DEFAULT = 200;
export const TRANSCRIPT_PAGE_MAX = 500;

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: string[];
}

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

export interface QuestionItem {
  id?: string;
  allowOther?: boolean;
  choices?: { label: string; description?: string }[];
  question: string;
  options: string[];
  multiSelect: boolean;
  header?: string;
  descriptions?: string[];
}

export type ToolDetail =
  | { kind: "bash"; command: string; description?: string }
  | { kind: "read"; path: string }
  | {
      kind: "edit";
      path: string;
      added: number;
      removed: number;
      hunks: DiffHunk[];
      truncated: boolean;
    }
  | { kind: "search"; pattern: string; path?: string }
  | { kind: "fetch"; target: string }
  | {
      kind: "task";
      description: string;
      prompt: string;
      agentType?: string;
      agent?: SubagentRun;
    }
  | { kind: "todos"; todos: TodoItem[] }
  | { kind: "question"; questions: QuestionItem[] }
  | { kind: "plan"; plan: string }
  | { kind: "other"; input: string };

export type SubagentState = "running" | "done" | "failed";

export interface SubagentRun {
  id: string;
  state: SubagentState;
  endedAt?: string;
}

export type UserDecision = "allow_once" | "allow_session" | "deny";

export interface ToolResult {
  text: string;
  isError: boolean;
  truncated: boolean;
  at?: string;
  decision?: UserDecision;
}

export type ChatEventBody =
  | {
      type: "user";
      text: string;
      changesContext?: boolean;
      attachments?: SessionAttachment[];
    }
  | { type: "assistant"; text: string; partial?: boolean; ended?: boolean }
  | { type: "thinking"; text: string; durationMs?: number }
  | {
      type: "tool";
      name: string;
      summary: string;
      detail: ToolDetail;
      result?: ToolResult;
    }
  | { type: "error"; text: string }
  | { type: "notice"; text: string; commandOutput?: boolean }
  | {
      type: "compaction";
      trigger?: string;
      preTokens?: number;
      summary?: string;
    }
  | { type: "context_cleared" }
  | { type: "turn"; durationMs?: number; costUsd?: number }
  | { type: "unknown"; entryType: string };

export interface RewindState {
  paginated?: boolean;
  ranges: {
    requestId: string;
    messageId: string;
    ids: string[];
    files: string[];
  }[];
  pending?: { cursor: string | null; from: number };
}

export interface RewindResult {
  files: (SessionAttachment & { data: string })[];
}

export type ChatEvent = ChatEventBody & {
  id: string;
  seq: number;
  at?: string;
  parent?: string;
  turnId?: string;
  editable?: boolean;
};

export interface TranscriptFormat {
  unknownCount: number;
}

export interface TranscriptPage {
  usage?: SessionUsage;
  found: boolean;
  sessionId: string | null;
  generation: string;
  rev: number;
  events: ChatEvent[];
  hasOlder: boolean;
  format: TranscriptFormat;
}

export interface TranscriptDelta {
  replay?: boolean;
  usage?: SessionUsage;
  generation: string;
  rev: number;
  events: ChatEvent[];
  format: TranscriptFormat;
}
