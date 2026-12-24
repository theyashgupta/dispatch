import type { CodexId, CodexFailure } from "../utils/index.js";
export interface CodexNotification {
  method: string;
  params: Record<string, unknown>;
}
export interface CodexRequest extends CodexNotification {
  id: CodexId;
}
export interface CodexCallbacks {
  onReply?: (method: string, result: unknown, threadId?: string) => void;
  onNotification?: (message: CodexNotification) => void;
  onRequest?: (message: CodexRequest) => void;
  onCallbackError?: (error: unknown) => void;
  onFailure?: (failure: CodexFailure) => void;
}
