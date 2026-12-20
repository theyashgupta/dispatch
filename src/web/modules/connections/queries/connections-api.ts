import type {
  CalendarChoice,
  CalendarErrorCode,
  CalendarSettingsPatch,
  CalendarStatus,
  FilterCapabilities,
  FilterOption,
  LinearStateMap,
  SourceFilters,
} from "../../../../shared/types.js";
import { http, type ApiResult, httpError } from "@/lib/http";

export type LinearOptionDimension = "assignees" | "projects" | "teams";

/**
 * Read the Linear source's persisted filters plus its capability descriptor: GET /api/sources/linear/filters.
 *
 * @remarks
 * The apiKey never crosses this boundary, so the route returns only `{ filters, capabilities }`.
 * Throws on any non-2xx so the modal can surface a load failure.
 */
export async function getLinearFilters(): Promise<{
  filters: SourceFilters;
  capabilities: FilterCapabilities;
}> {
  const result = await http<{
    filters: SourceFilters;
    capabilities: FilterCapabilities;
  }>("/api/sources/linear/filters");
  if (!result.ok) {
    throw httpError("getLinearFilters", result);
  }
  return result.data;
}

/**
 * List the live workspace options for one multi-select dimension: GET /api/sources/linear/options?dimension=.
 *
 * @remarks
 * Resolves the `options` array plus a `truncated` flag, true when the source capped the list at
 * its first page. Throws on any non-2xx, including the 502 upstream failure, so the modal shows
 * its per-dimension load-failure line.
 */
export async function getLinearOptions(
  dimension: LinearOptionDimension,
): Promise<{ options: FilterOption[]; truncated: boolean }> {
  const result = await http<{
    options: FilterOption[];
    truncated?: boolean;
  }>(`/api/sources/linear/options?dimension=${encodeURIComponent(dimension)}`);
  if (!result.ok) {
    throw httpError("getLinearOptions", result);
  }
  return {
    options: result.data.options,
    truncated: result.data.truncated === true,
  };
}

/**
 * Count the tickets a draft filter would match: POST /api/sources/linear/preview.
 *
 * @remarks
 * Advisory only and must never block Save, so any failure resolves to `null`, the preview-
 * unavailable sentinel, instead of rejecting. A 2xx resolves `{ count, more }`.
 */
export async function previewLinearFilters(
  filters: SourceFilters,
): Promise<{ count: number; more: boolean } | null> {
  try {
    const result = await http<{ count: number; more: boolean }>(
      "/api/sources/linear/preview",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters }),
      },
    );
    if (!result.ok) {
      return null;
    }
    return result.data;
  } catch {
    return null;
  }
}

/**
 * Persist the Linear source's filter draft: PUT /api/sources/linear/filters.
 *
 * @remarks
 * A 200 resolves `{ ok: true }`, a 400 resolves `{ ok: false, error }` from the parsed body for
 * the modal to show verbatim, and any other status throws.
 */
export async function saveLinearFilters(
  filters: SourceFilters,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await http("/api/sources/linear/filters", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filters }),
  });
  if (result.ok) {
    return { ok: true };
  }
  if (result.status === 400) {
    return { ok: false, error: result.error ?? "Couldn't save filters." };
  }
  throw httpError("saveLinearFilters", result);
}

/**
 * Read the saved column-to-state map: GET /api/config/linear-state-map.
 *
 * @remarks
 * Throws on any non-2xx.
 */
export async function getLinearStateMap(): Promise<LinearStateMap> {
  const result = await http<{ stateMap: LinearStateMap }>(
    "/api/config/linear-state-map",
  );
  if (!result.ok) {
    throw httpError("getLinearStateMap", result);
  }
  return result.data.stateMap;
}

/** Save the whole column-to-state map: PUT /api/config/linear-state-map. */
export async function saveLinearStateMap(
  stateMap: LinearStateMap,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const result = await http("/api/config/linear-state-map", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stateMap }),
    });
    if (result.ok) return { ok: true };
    return {
      ok: false,
      error: result.error ?? "Couldn't save the state map. Try again.",
    };
  } catch {
    return { ok: false, error: "Could not reach Dispatch. Try again." };
  }
}

type CalendarResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CalendarErrorCode };

function calendarResult<T>(
  result: ApiResult<unknown>,
  read: (body: unknown) => T,
): CalendarResult<T> {
  if (!result.ok) {
    if (result.status === 409) {
      return {
        ok: false,
        error: (result.error ?? "failed") as CalendarErrorCode,
      };
    }
    throw new Error(`calendar request failed: ${result.status}`);
  }
  return { ok: true, value: read(result.data) };
}

/**
 * List this Mac's calendars: POST /api/calendar/calendars with no body.
 *
 * @remarks
 * A 409 carries the read's error code, which the card shows, and other failures throw.
 */
export async function listCalendars(): Promise<
  CalendarResult<CalendarChoice[]>
> {
  return calendarResult(
    await http("/api/calendar/calendars", { method: "POST" }),
    (body) => (body as { calendars: CalendarChoice[] }).calendars,
  );
}

/**
 * Save Calendar settings: PUT /api/calendar/settings.
 *
 * @remarks
 * Enabling runs one test read on the server, so a 409 carries its error code and nothing was
 * saved.
 */
export async function putCalendarSettings(
  patch: CalendarSettingsPatch,
): Promise<CalendarResult<CalendarStatus>> {
  return calendarResult(
    await http("/api/calendar/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
    (body) => body as CalendarStatus,
  );
}

/**
 * Check the Calendar permission: POST /api/calendar/access/check with no body.
 *
 * @remarks
 * The server answers the status after the check, which can take up to 125 s while the prompt waits
 * for an answer.
 */
export async function checkCalendarAccess(): Promise<
  CalendarResult<CalendarStatus>
> {
  return calendarResult(
    await http("/api/calendar/access/check", { method: "POST" }),
    (body) => body as CalendarStatus,
  );
}
