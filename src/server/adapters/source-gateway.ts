import {
  buildRegistry,
  calendarSourceFor,
  getLinearSource,
  getSource,
  isSourceEnabled,
  listSources,
} from "../sources/registry.js";
import {
  fetchLinearAccount,
  testLinearConnection as testImpl,
} from "../sources/linear/linear.source.js";
import { fetchGithubLogin } from "../sources/github/github.source.js";
import { fetchPrDetail } from "../sources/github/github-pr.js";
export {
  fetchPrFiles,
  fetchPrState,
  fetchReviewComments,
  fetchReviewThreads,
  mergePr,
  postReview,
  postThreadReply,
  type ExistingReviewComment,
  type RawReviewThread,
  type PrState,
} from "../sources/github/github-pr.js";

export {
  GitHubAuthError,
  GitHubRequestError,
  GitHubSsoError,
} from "../sources/github/github.source.js";
export { RateLimited as SourceRateLimited } from "../sources/ticket.source.js";
import type {
  FilterCapabilities,
  FilterDimension,
  FilterOption,
  TicketSource,
} from "../sources/ticket.source.js";
import {
  CalendarSource,
  type CalendarSourceStatus,
} from "../sources/calendar/calendar.source.js";
import { calendarErrorCode } from "../sources/calendar/calendar-events.js";
import type {
  CalendarErrorCode,
  CalendarSourceConfig,
  Config,
  PrDetail,
  SourceFilters,
} from "../../shared/types.js";

export { LINEAR_GRAPHQL_URL } from "../sources/linear/linear.source.js";
export type { TicketSource };
export {
  setCredentialResolver,
  setMacCalendarReader,
} from "../sources/registry.js";

export class SourceNotFound extends Error {
  constructor(sourceId: string) {
    super(`unknown source: ${sourceId}`);
    this.name = "SourceNotFound";
  }
}

/**
 * Resolve a source id to its TicketSource.
 *
 * @remarks Only `linear` exists today. Anything else is a SourceNotFound the route turns into a
 * 404, keeping the not-found decision out of the routes layer. The eslint boundary forbids routes
 * from reaching into `sources`.
 */
function resolveSource(sourceId: string): TicketSource {
  if (sourceId !== "linear") {
    throw new SourceNotFound(sourceId);
  }
  return getLinearSource();
}

export function getSourceCapabilities(sourceId: string): FilterCapabilities {
  return resolveSource(sourceId).capabilities;
}

export function listSourceOptions(
  sourceId: string,
  dimension: Exclude<FilterDimension, "cycle">,
): Promise<{ options: FilterOption[]; truncated: boolean }> {
  return resolveSource(sourceId).listOptions(dimension);
}

export function countSourceMatches(
  sourceId: string,
  filters: SourceFilters,
): Promise<{ count: number; more: boolean }> {
  return resolveSource(sourceId).countMatches(filters);
}

export function rebuildSources(config: Config): void {
  buildRegistry(config);
}

export function testLinearConnection(apiKey: string): Promise<boolean> {
  return testImpl(apiKey);
}

/**
 * Check a key live and return its account, or null when the source rejects it.
 *
 * @remarks Re-throws every failure that is not a credential rejection so the route can answer
 * unreachable.
 */
export function checkSourceKey(
  sourceId: string,
  apiKey: string,
): Promise<{ account?: string } | null> {
  resolveSource(sourceId);
  return fetchLinearAccount(apiKey);
}

/**
 * Check a GitHub token live and return its login, or null when GitHub rejects it.
 *
 * @remarks Re-throws every other failure, including the SSO error, so callers can tell them apart.
 */
export function checkGithubToken(
  token: string,
): Promise<{ account?: string } | null> {
  return fetchGithubLogin(token);
}

export function fetchGithubPr(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<PrDetail> {
  return fetchPrDetail(token, owner, repo, number);
}

export function enabledSource(sourceId: string): TicketSource | undefined {
  return isSourceEnabled(sourceId) ? getSource(sourceId) : undefined;
}

export function sourceState(
  sourceId: string,
): "enabled" | "disabled" | "unknown" {
  if (!getSource(sourceId)) return "unknown";
  return isSourceEnabled(sourceId) ? "enabled" : "disabled";
}

export function vaultKeyUsers(
  name: string,
  sources: readonly TicketSource[] = listSources(),
): string[] {
  return sources.filter((s) => s.vaultKeys.includes(name)).map((s) => s.id);
}

/**
 * Run one calendar read with candidate settings (the error code on failure, null on success).
 *
 * @remarks The read uses a throwaway source, so nothing reaches the store before the user's
 * settings are saved.
 */
export async function testCalendarRead(
  settings: CalendarSourceConfig,
): Promise<CalendarErrorCode | null> {
  try {
    await calendarSourceFor(() => settings).fetch();
    return null;
  } catch (err) {
    return calendarErrorCode(err);
  }
}

export function calendarReadStatus(): CalendarSourceStatus {
  const source = getSource("calendar");
  return source instanceof CalendarSource ? source.status : {};
}
