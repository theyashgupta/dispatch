export type ActivityKind = "status" | "model" | "tool";

export interface ActivityItem {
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
