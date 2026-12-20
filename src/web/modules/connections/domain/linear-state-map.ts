import {
  MAPPED_COLUMNS,
  resolveTargetState,
} from "../../../../shared/linear-state-map.js";
import type {
  LinearStateMap,
  LinearWorkflow,
  MappedColumn,
} from "../../../../shared/types.js";

export function resolvedMap(
  workflow: LinearWorkflow,
  saved: LinearStateMap,
): LinearStateMap {
  return Object.fromEntries(
    workflow.teams.map((team) => [
      team.id,
      Object.fromEntries(
        MAPPED_COLUMNS.map((column) => [
          column,
          resolveTargetState(saved[team.id], team.states, column),
        ]),
      ),
    ]),
  );
}

/**
 * The draft the state map rows show.
 *
 * @remarks Save writes every team's six columns explicitly, so the defaults the user saw become the stored choice.
 */
export function stateMapDraft(
  workflow: LinearWorkflow,
  saved: LinearStateMap,
  edits: LinearStateMap,
): LinearStateMap {
  return Object.fromEntries(
    Object.entries(resolvedMap(workflow, saved)).map(([teamId, columns]) => [
      teamId,
      { ...columns, ...edits[teamId] },
    ]),
  );
}

export function chooseState(
  edits: LinearStateMap,
  teamId: string,
  column: MappedColumn,
  value: string,
): LinearStateMap {
  return {
    ...edits,
    [teamId]: { ...edits[teamId], [column]: value === "" ? null : value },
  };
}

export const NO_SYNC_VALUE = "__no-sync__";

export function selectValueFor(choice: string | null | undefined): string {
  return choice ? choice : NO_SYNC_VALUE;
}

export function choiceFromSelectValue(value: string): string {
  return value === NO_SYNC_VALUE ? "" : value;
}
