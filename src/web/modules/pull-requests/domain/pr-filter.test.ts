import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_PR_FILTERS } from "../../../../shared/pr-rows.js";
import { targetRow } from "./pr-list-rows.js";
import {
  changeGroup,
  filterGroups,
  filterList,
  parseFilters,
} from "./pr-filter.js";

const avatar = "https://avatars.githubusercontent.com/u/1";
const author = { login: "Mona", avatar };
const base = targetRow({ owner: "a", name: "app", number: 1 });
const draft = {
  ...base,
  author: author.login,
  authorAvatar: avatar,
  state: "Draft" as const,
  reviewRequestedFromMe: true,
};
const bot = { ...base, key: "bot", author: "dependabot[bot]", repo: "a/web" };
const rows = [draft, bot, { ...base, key: "unknown" }];
const empty = { authors: [], repos: [], states: [] };
const list = (raw: unknown) =>
  filterList(rows, parseFilters(raw), NO_PR_FILTERS, "Mona", "", null);

test("missing, corrupt and wrong storage shapes give empty groups", () => {
  const invalid = { authors: 1, repos: {}, states: false };
  for (const raw of [undefined, null, "{", [], invalid]) {
    assert.deepEqual(parseFilters(raw), empty);
  }
});

test("restore valid entries once and discard unknown states and invalid fields", () => {
  assert.deepEqual(
    parseFilters({
      authors: [
        null,
        {},
        author,
        { ...author, avatar: "" },
        { login: "", avatar },
      ],
      repos: ["", "a/app", 3, "a/app"],
      states: ["Draft", "Draft", "other", null],
    }),
    { authors: [author], repos: ["a/app"], states: ["Draft"] },
  );
});

test("two saved selections restore independently", () => {
  const first = parseFilters({ authors: [author] });
  const second = parseFilters({ repos: ["a/web"] });
  assert.deepEqual(first, { ...empty, authors: [author] });
  assert.deepEqual(second, { ...empty, repos: ["a/web"] });
});

test("empty groups keep all rows", () => {
  assert.deepEqual(list(empty).visible, rows);
});

test("exact author selection excludes missing authors and accepts bots", () => {
  const lower = { ...author, login: "mona" };
  assert.deepEqual(list({ authors: [lower] }).visible, []);
  const authors = [author, { login: bot.author, avatar: "" }];
  assert.deepEqual(list({ authors }).visible, [draft, bot]);
});

test("any value in each group must match across all groups", () => {
  const repos = ["a/app", "a/web"];
  const states = ["Draft", "Open"];
  assert.deepEqual(list({ repos, states }).visible, rows);
  assert.deepEqual(list({ authors: [author], repos: ["a/web"] }).visible, []);
  assert.deepEqual(list({ repos: ["a/web"], states: ["Draft"] }).visible, []);
});

test("a requested draft matches both review choices", () => {
  for (const state of ["Needs my review", "Draft"]) {
    assert.deepEqual(list({ states: [state] }).visible, [draft]);
  }
});

for (const state of ["Open", "Approved", "Changes requested"] as const) {
  test(state + " matches the row state", () => {
    const row = { ...bot, state };
    const result = filterList(
      [draft, row],
      { ...empty, states: [state] },
      NO_PR_FILTERS,
      null,
      "",
      null,
    );
    assert.deepEqual(result.visible, [row]);
  });
}

const selection = parseFilters({ authors: [author] });

test("a pinned checkbox exception contributes to every matching tab", () => {
  const result = filterList(
    rows,
    selection,
    NO_PR_FILTERS,
    "Mona",
    "",
    bot.key,
  );
  assert.deepEqual(result.visible, [draft, bot]);
  assert.deepEqual(result.counts, { all: 2, requested: 1, mine: 1 });
});

test("text search excludes the selected row", () => {
  const result = filterList(
    rows,
    selection,
    NO_PR_FILTERS,
    "Mona",
    "Mona",
    bot.key,
  );
  assert.deepEqual(result.visible, [draft]);
  assert.deepEqual(result.counts, { all: 1, requested: 1, mine: 1 });
});

for (const tab of ["mine", "reviewRequested"] as const) {
  test(tab + " excludes the selected row outside its scope", () => {
    const result = filterList(
      rows,
      selection,
      { ...NO_PR_FILTERS, [tab]: true },
      "Mona",
      "",
      bot.key,
    );
    assert.deepEqual(result.visible, [draft]);
    assert.equal(result.counts[tab === "mine" ? "mine" : "requested"], 1);
  });
}

for (const [reviewDecision, expected] of [
  ["APPROVED", "Approved"],
  ["CHANGES_REQUESTED", "Changes requested"],
  ["", "Open"],
] as const) {
  test("a requested PR also matches " + expected + " unless drafted", () => {
    const row = {
      ...draft,
      state: "Review requested from me" as const,
      reviewFacts: { draft: false, reviewDecision },
    };
    const asDraft = { ...draft, reviewFacts: { draft: true, reviewDecision } };
    const result = filterList(
      [row, asDraft],
      { ...empty, states: [expected] },
      NO_PR_FILTERS,
      null,
      "",
      null,
    );
    assert.deepEqual(result.visible, [row]);
    const states = filterGroups([row, asDraft], empty)[2].options;
    assert.deepEqual(
      states.map(({ label, count }) => [label, count]),
      [
        ["Needs my review", 2],
        ["Changes requested", Number(expected === "Changes requested")],
        ["Approved", Number(expected === "Approved")],
        ["Draft", 1],
        ["Open", Number(expected === "Open")],
      ],
    );
  });
}

test("counts include all loaded rows even across active groups", () => {
  const groups = filterGroups(rows, parseFilters({ repos: ["a/web"] }));
  assert.deepEqual(
    groups[0].options.map((o) => o.count),
    [1, 1],
  );
  assert.deepEqual(
    groups[1].options.map((o) => o.count),
    [2, 1],
  );
  assert.deepEqual(
    groups[2].options.map((o) => o.count),
    [1, 0, 0, 1, 2],
  );
});

test("absent selections retain the avatar and stay checked at zero", () => {
  const [authors, repos] = filterGroups([], {
    ...empty,
    authors: [author],
    repos: ["a/web"],
  });
  assert.deepEqual(authors.options, [
    { label: "Mona", avatar, checked: true, count: 0 },
  ]);
  assert.deepEqual(repos.options, [
    { label: "a/web", checked: true, count: 0 },
  ]);
});

for (const size of [0, 1, 8, 9, 60]) {
  test(
    "author search threshold and full logins for " + size + " authors",
    () => {
      const entries = Array.from({ length: size }, (_, i) => ({
        ...draft,
        author: "a".repeat(100) + i,
      }));
      const [group] = filterGroups([...entries, base], empty);
      assert.equal(group.options.length, size);
      assert.equal(group.searchable, size > 8);
      assert.equal(group.options[0]?.label, entries[0]?.author);
    },
  );
}

test("select all, toggle and clear affect only the chosen group", () => {
  const initial = { ...empty, repos: ["a/web"] };
  const [authors] = filterGroups(rows, initial);
  const all = changeGroup(initial, authors, "all");
  assert.equal(all.authors.length, 2);
  const [checked] = filterGroups(rows, all);
  const option = checked.options.find((item) => item.label === bot.author);
  assert.ok(option);
  const one = changeGroup(all, checked, option);
  assert.deepEqual(one, { ...initial, authors: [author] });
  assert.deepEqual(changeGroup(one, checked, "clear"), initial);
});
