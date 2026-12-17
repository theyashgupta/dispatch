import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyPrQuery } from "./pr-query.js";

test("blank and partial searches stay local", () => {
  assert.deepEqual(classifyPrQuery("   "), { kind: "empty" });
  for (const text of ["fix bug", "#14", "Org/app", "Org/app#"]) {
    assert.deepEqual(classifyPrQuery(` ${text} `), { kind: "text", text });
  }
});

test("short references and GitHub links identify the same pull request", () => {
  for (const input of [
    " Org/app.ui#14 ",
    "https://github.com/Org/app.ui/pull/14",
    "https://GITHUB.COM/Org/app.ui/pull/14/files?diff=split#L1",
    "https://github.com/Org/app.ui/pull/14#discussion",
  ]) {
    assert.deepEqual(classifyPrQuery(input), {
      kind: "target",
      target: { owner: "Org", name: "app.ui", number: 14 },
    });
  }
});

test("the parsed hostname must match github.com exactly", () => {
  for (const host of [
    "git.example",
    "github.com.evil.tld",
    "github.com@evil.tld",
  ]) {
    const input = `https://${host}/org/app/pull/14`;
    assert.equal(classifyPrQuery(input).kind, "other-host");
  }
});

test("invalid links and unsafe targets cannot trigger a lookup", () => {
  for (const path of [
    "org/app/issues/14",
    "org/app/commit/abc",
    "org/app/pull/",
    "org/app/pull/14abc",
    "org/app/pull/0",
    "org/app/pull/9007199254740993",
    "./org/app/pull/14",
    "org/../org/app/pull/14",
    "org/%2e/app/pull/14",
  ]) {
    assert.equal(classifyPrQuery(`https://github.com/${path}`).kind, "not-pr");
  }
  for (const input of ["https://", "./app#1", "org/..#2", "org/app#0"]) {
    assert.equal(classifyPrQuery(input).kind, "not-pr");
  }
});

test("a bare github.com prefix follows HTTPS link rules without changing case", () => {
  for (const link of [
    "github.com/Org/App/pull/14",
    "GitHub.COM/Org/App/pull/14/files#L2",
    "github.com/Org/App/issues/14",
    "github.com/Org/../Org/App/pull/14",
  ]) {
    const expected = classifyPrQuery(`https://${link}`);
    assert.deepEqual(classifyPrQuery(` ${link} `), expected);
  }
});
