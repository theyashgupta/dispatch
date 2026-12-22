export type CodexId = number | string;
export type CodexMode = "read" | "ask";
export type CodexApproval = "untrusted" | "on-request";
export interface CodexFailure extends Error {
  kind:
    | "transport"
    | "other"
    | "limit"
    | "busy"
    | "auth"
    | "sandbox"
    | "policy"
    | "context";
  code: string;
  retry: "now" | "at" | "no";
}

const TESTED = ["0.178.0"];
export function versionWarning(agent: unknown) {
  const version =
    typeof agent === "string"
      ? /^dispatch\/([^\s]+)/.exec(agent)?.[1]
      : undefined;
  if (!version) return "The server did not give a version.";
  if (!TESTED.includes(version)) return "Untested Codex version " + version;
  return undefined;
}
export function policy(
  mode: CodexMode,
  cwd: string,
  approval: CodexApproval = "on-request",
) {
  return {
    approvalPolicy: approval === "untrusted" ? approval : "on-request",
    approvalsReviewer: "user",
    sandboxPolicy:
      mode === "ask"
        ? {
            type: "workspaceWrite",
            writableRoots: [cwd],
            networkAccess: false,
            excludeTmpdirEnvVar: true,
            excludeSlashTmp: true,
          }
        : { type: "readOnly", networkAccess: false },
  };
}
const hidden = new Set([
  "email",
  "userId",
  "accountId",
  "workspaceName",
  "workspaceRouting",
  "displayName",
  "accountName",
  "rateLimitUpsell",
  "installationId",
  "sessionToken",
  "authToken",
  "accessToken",
  "token",
]);
function clean(text: string) {
  return text.replace(
    /[\w.+-]{1,128}@[\w.-]+\.[\w-]+|(?:\bBearer\s+|\b(?:sk-|gh[pousr]_|github_pat_|eyJ)|\b(?:[\w-]*token|api[_-]?key)\s*[:=]\s*)[\w./+=-]+|[\w]{40,}/gi,
    "[masked]",
  );
}
function mask(value: unknown, exact: boolean): unknown {
  if (typeof value === "string") return exact ? value : clean(value);
  if (Array.isArray(value)) return value.map((item) => mask(item, exact));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      hidden.has(key) ? "[masked]" : mask(item, exact && key !== "error"),
    ]),
  );
}
interface RpcError {
  code: number;
  message: string;
  data?: { codexErrorInfo?: unknown };
}
interface Message {
  id?: CodexId;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: RpcError;
}
export function readMessage(text: string): Message {
  const raw = JSON.parse(text) as Message;
  const exact =
    raw.method !== undefined &&
    (raw.id !== undefined || raw.method.startsWith("item/"));
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      hidden.has(key) ? "[masked]" : mask(value, exact && key === "params"),
    ]),
  );
}
export function failure(
  kind: CodexFailure["kind"],
  code: string,
  message: string,
): CodexFailure {
  const retry: CodexFailure["retry"] =
    kind === "transport" || kind === "busy"
      ? "now"
      : kind === "limit"
        ? "at"
        : "no";
  return Object.assign(new Error(clean(message)), {
    kind,
    code: clean(code),
    retry,
  });
}
const kinds = new Map<string, CodexFailure["kind"]>([
  ["usageLimitExceeded", "limit"],
  ["rateLimitReachedType", "limit"],
  ["unauthorized", "auth"],
  ["contextWindowExceeded", "context"],
  ["serverOverloaded", "busy"],
  ["rateLimitExceeded", "busy"],
  ["cyberPolicy", "policy"],
  ["bioPolicy", "policy"],
  ["misalignmentPolicyViolation", "policy"],
  ["sandboxError", "sandbox"],
  ["responseStreamDisconnected", "transport"],
]);
export function rpcFailure(error: RpcError) {
  const info = error.data?.codexErrorInfo;
  const name =
    typeof info === "string"
      ? info
      : info && typeof info === "object"
        ? Object.keys(info)[0]
        : undefined;
  const missing =
    error.code === -32601 ||
    (error.code === -32600 && /unknown variant/i.test(error.message));
  return failure(
    kinds.get(name ?? "") ?? "other",
    missing ? "method-missing" : (name ?? String(error.code)),
    error.message,
  );
}
