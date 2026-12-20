import type { SourceFilters } from "../../../shared/types.js";

export interface LinearIssueFilter {
  assignee?: { id: { in: string[] } };
  team?: { id: { in: string[] } };
  project?: { id: { in: string[] } };
  cycle?: { isActive: { eq: true } };
  state:
    | { type: { eq: "unstarted" } }
    | { type: { in: ["unstarted", "started"] } };
}

/**
 * Translate a `SourceFilters` selection into a query-shape decision, shared by `fetch()` and `countMatches()` so the two can never drift.
 *
 * @remarks `viewer.assignedIssues` keeps the implicit assigned-to-me scope while still accepting
 * team/project/cycle/state, so a non-empty assignee multi-select is the ONLY thing that forces
 * the root `issues()` shape (which viewer-scope cannot express). The builder never emits
 * `assignee`/`team`/`project` with an empty membership list, which Linear would treat as
 * match-nothing and wipe the board.
 */
export function buildLinearQuery(filters: SourceFilters): {
  useViewerScope: boolean;
  filter: LinearIssueFilter;
} {
  const filter: LinearIssueFilter = {
    state: filters.includeActive
      ? { type: { in: ["unstarted", "started"] } }
      : { type: { eq: "unstarted" } },
  };
  if (filters.assignees.length > 0) {
    filter.assignee = { id: { in: filters.assignees } };
  }
  if (filters.teams.length > 0) {
    filter.team = { id: { in: filters.teams } };
  }
  if (filters.projects.length > 0) {
    filter.project = { id: { in: filters.projects } };
  }
  if (filters.currentCycle) {
    filter.cycle = { isActive: { eq: true } };
  }
  return { useViewerScope: filters.assignees.length === 0, filter };
}
