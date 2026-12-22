export type ActivityKind = "status" | "model" | "tool";

export interface ToolWork {
  kind: "command" | "read" | "edit";
  input: string;
}

export interface ActivityItem {
  work?: ToolWork;
  kind: ActivityKind;
  label: string;
  startedAt?: string;
  detail?: string;
  thinking?: boolean;
}

export interface SessionActivity {
  items: ActivityItem[];
  at: string;
}
