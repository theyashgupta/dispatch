import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrDetail } from "../../../../shared/types.js";
import { prReviewSessionId } from "../../../../shared/pr-review.js";
import { addRecentPr } from "./pr-recent.js";
import { pinnedRow } from "./pr-list-rows.js";
import { prFailureText } from "./pr-error-copy.js";
import {
  isPinnedPr,
  recentRow,
  lookupMessage,
  lookupPlan,
  lookupSections,
  lookupState,
  prFromDetail,
  prLookupFailure,
  unlistedRecent,
} from "./pr-lookup.js";

const target = { owner: "Org", name: "App", number: 9 };
const detail = {
  title: "Fix tabs",
  author: "amy",
  draft: true,
  state: "open",
  additions: 12,
  deletions: 2,
} as PrDetail;

test("an invalid detail URL falls back to the typed target and keeps metadata", () => {
  const row = prFromDetail(target, { ...detail, url: "https://example.org" });
  assert.equal(row.key, "github:Org/App#9");
  assert.equal(row.url, "https://github.com/Org/App/pull/9");
  assert.equal(row.title, detail.title);
  assert.equal(row.author, detail.author);
  assert.equal(row.state, "Draft");
  assert.deepEqual(row.lines, { additions: 12, deletions: 2 });
  assert.equal(row.itemId, undefined);
});

test("recent skips listed targets before filters and keeps storage order", () => {
  const other = { ...target, number: 7 };
  const listed = prFromDetail(target, detail);
  assert.deepEqual(
    unlistedRecent([other, { ...target, name: "app" }, target], [listed]),
    [other],
  );
});

test("a URL replaces filtered groups and closed or merged results open", () => {
  for (const state of ["closed", "merged"] as const) {
    const row = prFromDetail(target, { ...detail, state });
    const sections = lookupSections("target", [row], [], () => undefined);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].label, "From URL");
    const [entry] = sections[0].rows;
    assert.equal(entry.row, row);
    assert.equal(entry.stateText, state === "merged" ? "Merged" : "Closed");
    assert.equal(entry.action.kind, "open");
  }
});

test("text search narrows the recent rows", () => {
  const match = prFromDetail(target, detail);
  const other = prFromDetail(
    { ...target, number: 10 },
    { ...detail, title: "Update settings" },
  );
  const [section] = lookupSections(
    "text",
    [other, match],
    [],
    () => undefined,
    "tabs",
  );
  assert.equal(section.step, "recent");
  assert.deepEqual(
    section.rows.map((entry) => entry.row),
    [match],
  );
});

test("recent rows stay separate and an open result keeps review actions", () => {
  const row = prFromDetail(target, detail);
  const [section] = lookupSections("empty", [row], [], () => undefined);
  assert.equal(section.label, "Recent");
  assert.equal(section.rows[0].action.kind, "start");
  assert.deepEqual(
    lookupSections("empty", [], [], () => undefined),
    [],
  );
});

test("the 404 sentence covers missing access and identifies the account", () => {
  const failure = { ok: false, error: "not-found" } as const;
  assert.match(prLookupFailure(failure, "amy"), /not found.*@amy.*access/i);
  assert.doesNotMatch(prLookupFailure(failure, null), /null|undefined/);
  for (const error of [
    "refused",
    "rate-limited",
    "sso-required",
    "no-credential",
  ]) {
    assert.equal(
      prLookupFailure({ ok: false, error }, "amy"),
      prFailureText(error),
    );
  }
});

test("lookup messages distinguish invalid links, loading and disconnection", () => {
  assert.match(lookupMessage("other-host", true) ?? "", /github\.com/);
  assert.match(lookupMessage("not-pr", true) ?? "", /not a pull request/i);
  assert.match(lookupMessage("target", true) ?? "", /loading/i);
  assert.match(lookupMessage("target", false) ?? "", /not connected/i);
  assert.equal(lookupMessage("text", true), null);
});

test("only settled unlisted targets can start a connected lookup", () => {
  const query = { kind: "target", target } as const;
  const listed = prFromDetail({ ...target, owner: "org" }, detail);
  const plan = lookupPlan(query, [listed], true, true);
  assert.equal(plan.listed, listed);
  assert.equal(plan.fetchTarget, null);
  assert.equal(lookupPlan(query, [], false, true).fetchTarget, null);
  assert.equal(lookupPlan(query, [], true, false).fetchTarget, null);
  assert.equal(lookupPlan(query, [], true, true).fetchTarget, target);
  assert.equal(lookupPlan({ kind: "empty" }, [], true, true).fetchTarget, null);
});

test("a listed row wins over a cached result and a pending lookup waits", () => {
  const listed = prFromDetail(target, detail);
  const success = { ok: true, detail } as const;
  const query = { kind: "target", target } as const;
  const plan = lookupPlan(query, [listed], true, true);
  assert.equal(lookupState(plan, success, "amy").match, listed);
  const pending = lookupPlan(query, [], true, false);
  assert.equal(lookupState(pending, success, "amy").loading, true);
  const ready = lookupPlan(query, [], true, true);
  assert.deepEqual(lookupState(ready, success, "amy").match, listed);
  const failure = { ok: false, error: "not-found" } as const;
  const failed = lookupState(ready, failure, "amy");
  assert.equal(failed.loading, false);
  assert.equal(failed.match, null);
  assert.match(failed.searchMessage ?? "", /@amy/);
});

test("recent selection and the rail use stored titles and preserve final state", () => {
  for (const githubState of ["closed", "merged"] as const) {
    const saved = {
      ...target,
      githubState,
      title: "Saved title",
      author: "sam",
    };
    const row = recentRow(saved);
    const [section] = lookupSections("empty", [row], [], () => undefined);
    const [entry] = section.rows;
    assert.equal(entry.row.title, saved.title);
    assert.equal(entry.row.author, saved.author);
    const label = githubState === "merged" ? "Merged" : "Closed";
    assert.equal(entry.stateText, label);
    assert.equal(pinnedRow([], row.key, null, [row]), row);
    assert.equal(isPinnedPr(row, [], [row]), true);
  }
});

test("fresh detail wins over storage and a previously pinned placeholder", () => {
  const saved = {
    ...target,
    title: "Old",
    author: "sam",
    githubState: "closed",
  } as const;
  const row = recentRow(saved, detail);
  const last = pinnedRow([], row.key, null);
  assert.equal(pinnedRow([], row.key, last, [row]), row);
  assert.equal(row.title, detail.title);
  assert.equal(row.author, detail.author);
  assert.equal(row.githubState, "open");
  assert.equal(isPinnedPr(row, [], [row]), false);
  assert.equal(isPinnedPr(row, [], []), true);
  assert.equal(isPinnedPr(row, [row], []), false);
});

test("GitHub casing identifies the route, review session and Recent entry", () => {
  const canonical = { ...detail, url: "https://github.com/Org/App/pull/9" };
  const row = prFromDetail({ owner: "org", name: "APP", number: 9 }, canonical);
  assert.equal(row.key, "github:Org/App#9");
  assert.equal(row.repo, "Org/App");
  assert.equal(row.url, canonical.url);
  const id = prReviewSessionId(row.owner, row.name, row.number);
  assert.equal(id, "Org__App__9");
  const [saved] = addRecentPr([], row);
  assert.equal(saved.owner, "Org");
  assert.equal(saved.name, "App");
  assert.equal(recentRow(saved).key, row.key);
});
