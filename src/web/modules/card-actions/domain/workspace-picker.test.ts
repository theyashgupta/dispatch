import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initialRepos,
  reviewRepoRows,
  chosenRepos,
  isRepoChecked,
  resolveFolder,
  pinnedRepoPath,
} from "./workspace-picker.js";

const repos = [
  { path: "/w/a", name: "a", base: "main" },
  { path: "/w/b", name: "b", base: "develop" },
];

test("the chosen folder wins while it is registered", () => {
  assert.equal(resolveFolder(["/x", "/y"], "/x", "/y"), "/y");
});

test("the remembered folder is the fallback for a folder that was removed", () => {
  assert.equal(resolveFolder(["/x", "/y"], "/y", "/gone"), "/y");
});

test("the first folder is the fallback without a remembered one", () => {
  assert.equal(resolveFolder(["/x", "/y"], "/gone", null), "/x");
});

test("the folder equal to the preferred path is selected", () => {
  assert.equal(
    resolveFolder(["/w/api", "/w/sample"], "/w/api", null, "/w/sample"),
    "/w/sample",
  );
});

test("a registered parent of the preferred path is selected", () => {
  assert.equal(
    resolveFolder(["/x", "/w"], "/x", null, "/w/repos/sample"),
    "/w",
  );
});

test("the longest folder that holds the preferred path wins", () => {
  assert.equal(
    resolveFolder(["/w", "/w/repos", "/other"], null, null, "/w/repos/sample"),
    "/w/repos",
  );
});

test("a preferred path that no folder holds falls back to the remembered folder", () => {
  assert.equal(resolveFolder(["/x", "/y"], "/y", null, "/w/sample"), "/y");
  assert.equal(resolveFolder(["/w2"], null, null, "/w/sample"), "/w2");
});

test("the chosen folder still wins over the preferred path", () => {
  assert.equal(resolveFolder(["/x", "/w"], "/x", "/x", "/w/sample"), "/x");
});

test("no folder is selected without registered folders", () => {
  assert.equal(resolveFolder([], "/x", "/y"), null);
});

test("every repo is ticked until the user unticks it", () => {
  assert.equal(isRepoChecked({}, "/w/a"), true);
  assert.equal(isRepoChecked({ "/w/a": false }, "/w/a"), false);
});

test("the chosen repos skip unticked ones and take the base override", () => {
  assert.deepEqual(
    chosenRepos(repos, { "/w/b": false }, { "/w/a": "release" }),
    [{ path: "/w/a", base: "release" }],
  );
});

test("the chosen repos of an undiscovered folder are empty", () => {
  assert.deepEqual(chosenRepos(null, {}, {}), []);
});

test("with ticks off by default only the repos the user ticks are chosen", () => {
  assert.equal(isRepoChecked({}, "/w/a", false), false);
  assert.equal(isRepoChecked({ "/w/a": true }, "/w/a", false), true);
  assert.deepEqual(chosenRepos(repos, { "/w/b": true }, {}, false), [
    { path: "/w/b", base: "develop" },
  ]);
});

test("the pinned repo is the clone in the folder, the kept clone of two, and none while loading or with no clone", () => {
  const folder = [
    { path: "/w/app", name: "app", base: "main" },
    { path: "/w/app-copy", name: "app-copy", base: "main" },
    { path: "/w/api", name: "api", base: "main" },
  ];
  const clones = ["/w/app", "/w/app-copy", "/elsewhere/app"];
  assert.equal(pinnedRepoPath(folder, clones, null), "/w/app");
  assert.equal(pinnedRepoPath(folder, clones, "/w/app-copy"), "/w/app-copy");
  assert.equal(pinnedRepoPath(folder, clones, "/elsewhere/app"), "/w/app");
  assert.equal(pinnedRepoPath(folder, ["/elsewhere/app"], null), null);
  assert.equal(pinnedRepoPath(null, clones, null), null);
  assert.equal(pinnedRepoPath(folder, null, null), null);
});

test("review context starts with the previous repositories and bases", () => {
  const extras = [{ path: "/w/b", base: "release" }];
  const { toggles, bases } = initialRepos(extras);
  assert.deepEqual(chosenRepos(repos, toggles, bases, false), extras);
});

test("a review keeps ticked context and edited bases across folders until unticked", () => {
  const lib = { path: "/other/lib", name: "lib", base: "main" };
  const previous = [
    { path: "/w/b", base: "release" },
    { path: lib.path, base: "dev" },
  ];
  const { toggles, bases } = initialRepos(previous);
  const first = reviewRepoRows(repos, [lib, repos[1]], toggles);
  assert.deepEqual(first.repos, [...repos, { ...lib, outsideFolder: true }]);
  assert.deepEqual(chosenRepos(first.repos, toggles, bases, false), previous);
  const edited = { ...bases, [lib.path]: "next" };
  const added = { ...toggles, "/w/a": true };
  const switched = reviewRepoRows([lib], repos, added);
  assert.deepEqual(chosenRepos(switched.repos, added, edited, false), [
    { path: lib.path, base: "next" },
    { path: "/w/a", base: "main" },
    previous[0],
  ]);
  const removed = { ...added, [lib.path]: false };
  const back = reviewRepoRows(repos, [lib], removed);
  assert.deepEqual(back.repos, [...repos, { ...lib, outsideFolder: true }]);
  assert.deepEqual(chosenRepos(back.repos, removed, edited, false), [
    { path: "/w/a", base: "main" },
    previous[0],
  ]);
});

test("a missing repository is reported and excluded even on a fresh restart", () => {
  const { toggles, bases } = initialRepos([
    { path: "/gone/lib", base: "dev" },
    { path: "/w/b", base: "release" },
  ]);
  const rows = reviewRepoRows(repos, [], toggles);
  assert.deepEqual(rows.missingRepos, ["/gone/lib"]);
  assert.deepEqual(chosenRepos(rows.repos, toggles, bases, false), [
    { path: "/w/b", base: "release" },
  ]);
});
