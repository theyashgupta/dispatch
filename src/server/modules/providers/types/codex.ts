import type { ChatEventBody } from "../../../../shared/transcript-events.js";
import type { SessionUsage } from "../../../../shared/session-usage.js";
import type { TurnDetails } from "./provider-adapter.js";
import type { CodexId, CodexFailure } from "../utils/index.js";
export interface CodexNotification {
  method: string;
  params: Record<string, unknown>;
}
export interface CodexRequest extends CodexNotification {
  id: CodexId;
}
export interface CodexCallbacks {
  onNotification?: (message: CodexNotification) => void;
  onRequest?: (message: CodexRequest) => void;
  onCallbackError?: (error: unknown) => void;
  onFailure?: (failure: CodexFailure) => void;
}

export interface CodexLogLine {
  n: number;
  at: string;
  turnId?: string;
  event: TurnDetails;
  chat?:
    | ({ op: "new" | "set"; id: string } & ChatEventBody)
    | { op: "append"; id: string; text: string };
  usage?: Partial<
    Pick<SessionUsage, "model" | "tokens" | "contextMax" | "windows">
  >;
}
