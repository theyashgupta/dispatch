import type { ProviderResult } from "../../shared/types.js";
import { http, type ApiResult } from "@/lib/http";

export type { ProviderResult };

type ProviderResponse<T> = ApiResult<T> | null;

export async function providerFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<ProviderResponse<T>> {
  try {
    return await http<T>(url, init);
  } catch {
    return null;
  }
}

export function providerFailure(result: ProviderResponse<unknown>): {
  ok: false;
  error: string;
  message?: string;
  ssoUrl?: string;
} {
  if (!result || result.ok) return { ok: false, error: "unreachable" };
  const body = (result.body ?? {}) as {
    message?: unknown;
    ssoUrl?: unknown;
  };
  return {
    ok: false,
    error: result.error ?? "unreachable",
    ...(typeof body.message === "string" ? { message: body.message } : {}),
    ...(typeof body.ssoUrl === "string" ? { ssoUrl: body.ssoUrl } : {}),
  };
}
