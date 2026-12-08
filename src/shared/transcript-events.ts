export const CLAUDE_TRANSCRIPT_TESTED_VERSION = "2.1.339";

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
  question: string;
  options: string[];
  multiSelect: boolean;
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
  | { kind: "task"; description: string; prompt: string; agentType?: string }
  | { kind: "todos"; todos: TodoItem[] }
  | { kind: "question"; questions: QuestionItem[] }
  | { kind: "plan"; plan: string }
  | { kind: "other"; input: string };

export interface ToolResult {
  text: string;
  isError: boolean;
  truncated: boolean;
}

export type ChatEventBody =
  | { type: "user"; text: string }
  | { type: "assistant"; text: string }
  | { type: "thinking"; text: string; durationMs?: number }
  | {
      type: "tool";
      name: string;
      summary: string;
      detail: ToolDetail;
      result?: ToolResult;
    }
  | { type: "error"; text: string }
  | { type: "notice"; text: string }
  | { type: "compaction"; trigger?: string; preTokens?: number }
  | { type: "turn"; durationMs?: number; costUsd?: number }
  | { type: "unknown"; entryType: string };

export type ChatEvent = ChatEventBody & {
  id: string;
  seq: number;
  at?: string;
};

export interface TranscriptFormat {
  unknownCount: number;
  versions: string[];
  testedVersion: string;
}

export interface TranscriptPage {
  found: boolean;
  sessionId: string | null;
  generation: string;
  rev: number;
  events: ChatEvent[];
  hasOlder: boolean;
  format: TranscriptFormat;
}

export interface TranscriptDelta {
  generation: string;
  rev: number;
  events: ChatEvent[];
  format: TranscriptFormat;
}
