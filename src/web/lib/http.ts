import { SERVER_VERSION_HEADER } from "../../shared/server-version.js";
import { noteServerVersion } from "./http-version.js";
export {
  noteServerVersion,
  staleVersion,
  subscribeVersion,
} from "./http-version.js";
import { REMOTE_SESSION_REQUIRED } from "../../shared/remote-auth.js";

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      statusText: string;
      error: string | null;
      body: unknown;
    };

export type ApiFailure = Extract<ApiResult<unknown>, { ok: false }>;

const UNREADABLE = Symbol("unreadable");

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return UNREADABLE;
  }
}

export function httpError(name: string, failure: ApiFailure): Error {
  return new Error(`${name} failed: ${failure.status} ${failure.statusText}`);
}

export function payload(result: ApiResult<unknown>): unknown {
  return result.ok ? result.data : result.body;
}

/**
 * Fetches a URL and returns the status and parsed JSON body as a typed result.
 *
 * @remarks Network failures and aborts reject as fetch does, and 4xx and 5xx responses become data, and so does a 2xx whose non-empty body is not JSON. A body that fails to stream after the headers reads as empty unless the request was aborted. A 401 from the remote access gate reloads the page, because only a page request gets the login page.
 */
export async function http<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  const res = await fetch(url, init);
  noteServerVersion(res.headers.get(SERVER_VERSION_HEADER));
  const text = await res.text().catch((err: unknown) => {
    if (init?.signal?.aborted) throw err;
    return "";
  });
  return httpResult<T>(res, text);
}

export function httpResult<T>(
  res: Pick<Response, "status" | "statusText">,
  text: string,
): ApiResult<T> {
  const parsed = parseJson(text);
  const value = parsed === UNREADABLE ? null : parsed;
  if (res.status >= 200 && res.status < 300 && parsed !== UNREADABLE) {
    return { ok: true, status: res.status, data: value as T };
  }
  const code = (value as { error?: unknown } | null)?.error;
  if (res.status === 401 && code === REMOTE_SESSION_REQUIRED) {
    location.reload();
  }
  return {
    ok: false,
    status: res.status,
    statusText: res.statusText,
    error: typeof code === "string" ? code : null,
    body: value,
  };
}
