import {
  filterPrRows,
  type PrFilters,
  type PrRow,
} from "../../../../shared/pr-rows.js";
import { searchPrRows } from "./pr-list-rows.js";

const STATES = [
  "Needs my review",
  "Changes requested",
  "Approved",
  "Draft",
  "Open",
] as const;

type StateKey = (typeof STATES)[number];
interface Author {
  login: string;
  avatar: string;
}

export interface Selection {
  authors: Author[];
  repos: string[];
  states: StateKey[];
}

interface Option {
  label: string;
  avatar?: string;
  checked: boolean;
  count: number;
}

export interface FilterGroup {
  key: keyof Selection;
  label: string;
  searchable: boolean;
  options: Option[];
}

function entries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function validName(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Keep valid groups when one saved group is damaged or from another version. */
export function parseFilters(raw: unknown): Selection {
  const data = (raw ?? {}) as Partial<Selection>;
  const authors = new Map<string, Author>();
  for (const entry of entries(data.authors)) {
    const { login, avatar } = (entry ?? {}) as Partial<Author>;
    if (!validName(login) || authors.has(login) || typeof avatar !== "string") {
      continue;
    }
    authors.set(login, {
      login,
      avatar: avatar.startsWith("https://avatars.githubusercontent.com/")
        ? avatar
        : "",
    });
  }
  return {
    authors: [...authors.values()],
    repos: [...new Set(entries(data.repos).filter(validName))],
    states: STATES.filter((state) => entries(data.states).includes(state)),
  };
}

function matches(row: PrRow, state: StateKey) {
  if (state === "Needs my review") return row.reviewRequestedFromMe;
  if (!row.reviewFacts) return row.state === state;
  const { draft, reviewDecision } = row.reviewFacts;
  if (state === "Draft") return draft;
  if (draft) return false;
  if (state === "Approved") return reviewDecision === "APPROVED";
  if (state === "Changes requested")
    return reviewDecision === "CHANGES_REQUESTED";
  return reviewDecision === "";
}

/** Pin before counting so the selected row still respects search and tab scope. */
export function filterList(
  rows: readonly PrRow[],
  selection: Selection,
  scope: PrFilters,
  login: string | null,
  text: string,
  selectedKey: string | null,
) {
  const authors = new Set(selection.authors.map(({ login }) => login));
  const repos = new Set(selection.repos);
  const all = searchPrRows(rows, text).filter(
    (row) =>
      row.key === selectedKey ||
      ((!authors.size || authors.has(row.author)) &&
        (!repos.size || repos.has(row.repo)) &&
        (!selection.states.length ||
          selection.states.some((state) => matches(row, state)))),
  );
  const mine = filterPrRows(all, { mine: true, reviewRequested: false }, login);
  const requested = all.filter((row) => row.reviewRequestedFromMe);
  const active = scope.mine ? mine : scope.reviewRequested ? requested : all;
  return {
    visible: active,
    counts: { all: all.length, mine: mine.length, requested: requested.length },
  };
}

/** Seed counts with saved choices so a sync cannot strand a checked option. */
export function filterGroups(
  rows: readonly PrRow[],
  selection: Selection,
): FilterGroup[] {
  const authors = new Map<string, Option>();
  const repos = new Map<string, Option>();
  for (const { login, avatar } of selection.authors) {
    authors.set(login, { label: login, avatar, checked: true, count: 0 });
  }
  for (const label of selection.repos) {
    repos.set(label, { label, checked: true, count: 0 });
  }
  for (const { author, authorAvatar, repo } of rows) {
    if (author) {
      const option = authors.get(author) ?? {
        label: author,
        avatar: "",
        checked: false,
        count: 0,
      };
      option.avatar ||= authorAvatar;
      option.count++;
      authors.set(author, option);
    }
    const option = repos.get(repo) ?? { label: repo, checked: false, count: 0 };
    option.count++;
    repos.set(repo, option);
  }
  const sorted = (options: Map<string, Option>) =>
    [...options.values()].sort((a, b) => a.label.localeCompare(b.label));
  return [
    {
      key: "authors",
      label: "Author",
      searchable: authors.size > 8,
      options: sorted(authors),
    },
    {
      key: "repos",
      label: "Repository",
      searchable: false,
      options: sorted(repos),
    },
    {
      key: "states",
      label: "Review state",
      searchable: false,
      options: STATES.map((label) => ({
        label,
        checked: selection.states.includes(label),
        count: rows.filter((row) => matches(row, label)).length,
      })),
    },
  ];
}

/** A group action includes hidden search results and preserves the other groups. */
export function changeGroup(
  selection: Selection,
  group: FilterGroup,
  action: "all" | "clear" | Option,
): Selection {
  const chosen = group.options.filter((option) => {
    if (action === "all") return true;
    if (action === "clear") return false;
    return option === action ? !option.checked : option.checked;
  });
  const values = chosen.map(({ label, avatar }) =>
    group.key === "authors" ? { login: label, avatar } : label,
  );
  return parseFilters({ ...selection, [group.key]: values });
}
