import assert from "node:assert/strict";
import { test } from "node:test";
import { prEmptyState } from "./pr-list-copy.js";

test("a board with a GitHub remote and no pull request reads as no rows", () => {
  assert.deepEqual(prEmptyState({ repos: ["acme/api"], hasRows: false }), {
    kind: "no-rows",
    title: "No open pull requests",
    description: "Open pull requests in the board repositories show up here.",
  });
});

test("a board with no GitHub remote says so", () => {
  assert.deepEqual(prEmptyState({ repos: [], hasRows: false }), {
    kind: "no-remote",
    title: "No GitHub repositories",
    description: "No board repository has a GitHub remote.",
  });
});

test("an unknown repository list with no rows reads as no rows", () => {
  assert.deepEqual(prEmptyState({ repos: null, hasRows: false }), {
    kind: "no-rows",
    title: "No open pull requests",
    description: "Open pull requests in the board repositories show up here.",
  });
});

test("filters that hide every row get the filtered case", () => {
  const expected = {
    kind: "filtered",
    title: "No pull requests match the filter",
    description: "Change or clear the filter to see more pull requests.",
  };
  assert.deepEqual(
    prEmptyState({ repos: ["acme/api"], hasRows: true }),
    expected,
  );
  assert.deepEqual(prEmptyState({ repos: [], hasRows: true }), expected);
  assert.deepEqual(prEmptyState({ repos: null, hasRows: true }), expected);
});

test("a failed GitHub read with no rows shows the error, rows still win", () => {
  assert.deepEqual(
    prEmptyState({ repos: null, hasRows: false, loadError: "GitHub is down." }),
    {
      kind: "error",
      title: "Couldn't load pull requests",
      description: "GitHub is down.",
    },
  );
  assert.equal(
    prEmptyState({ repos: null, hasRows: true, loadError: "GitHub is down." })
      .kind,
    "filtered",
  );
});
